#Requires -Version 5.1
<#
.SYNOPSIS
	蔚蓝主题（dsh-ui-theme-azure）全部桌面壳补丁的统一入口：打补丁 / 还原 / 只看状态。

.DESCRIPTION
	这个插件只有一处补丁（tools/patch-desktop.mjs），里面装两条通道：
	  1. 拖出文件      window.__DSH_DRAG_OUT__        （file-drag 组件）
	  2. 删除会话      window.__DSH_SESSION_DELETE__   （session-delete 组件）
	本脚本负责把它们一次打齐、一次撤干净。

	为什么必须由 DSH 之外的进程来做：Agent 会话跑在 DSH 里，DSH 一退出它就无法操作，
	所以「关 DSH → 打补丁 → 重开 DSH」这几步不能靠 Agent，只能靠这个脚本。

	安全约定：
	  · **本脚本从不结束进程**：检测到 DSH 在运行就请你从托盘退出，按回车它再复查一遍；
	    没退干净就停下报错，绝不动 app.asar；
	  · **也不替你启动 DSH**：打完只提示「可以打开了」，想自动开就加 -Restart；
	  · 打完后**自检**：两个通道都得在。任一缺失就自动回滚，绝不把半成品留着让你重开；
	  · 还原后**自检**：两个通道都不在、且文件哈希与备份一致；
	  · 全程写日志 tools\azure-patch.log，出问题照着看。

.PARAMETER Action
	Apply（打补丁）| Restore（还原）| Status（只看状态，不动文件）

.PARAMETER DryRun
	只做检查：找出 DSH、找出 node、报告状态，不写任何文件。

.PARAMETER Restart
	打/还原完成后顺便替你启动 DSH。默认**不启动**（打开 DSH 是用户的节奏）。

.PARAMETER NoPause
	跑完不挂「按任意键」（脚本化调用）。

.PARAMETER InstallDir
	手动指定 DSH 安装目录（默认自动探测：环境变量 → 缓存 → 运行中的进程 → 注册表 → 常见路径）。
#>
[CmdletBinding()]
param(
	[ValidateSet('Apply', 'Restore', 'Status')]
	[string]$Action = 'Status',
	[switch]$DryRun,
	# 完成后顺便启动 DSH；默认不启动，打开 DSH 由用户决定
	[switch]$Restart,
	[switch]$NoPause,
	[string]$InstallDir,
	# 测试用：换一个进程名（指向副本时不会碰到真正的 DSH）
	[string]$ProcessName = 'DeepSeek Harness'
)

$ErrorActionPreference = 'Stop'
$tools = $PSScriptRoot
$project = Split-Path -Parent $tools
$logFile = Join-Path $tools 'azure-patch.log'
$cacheDir = Join-Path $env:LOCALAPPDATA 'DSHAzurePatch'
$cacheFile = Join-Path $cacheDir 'install-dir.txt'
$script:log = New-Object System.Collections.Generic.List[string]

function Say([string]$text) {
	$script:log.Add(("[{0}] {1}" -f (Get-Date -Format 'HH:mm:ss'), $text))
	Write-Host $text
}

function Save-Log {
	try {
		if (-not (Test-Path $cacheDir)) { New-Item -ItemType Directory -Path $cacheDir -Force | Out-Null }
		Set-Content -LiteralPath $logFile -Value $script:log -Encoding UTF8
	} catch { }
}

function Find-Node {
	# 顺序：PATH 里的 node → DSH 自带运行时的 node（没装 Node.js 的机器也有）→ 常见安装位置
	$list = @(
		(Get-Command node -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty Source)
	)
	$runtimes = Join-Path $env:USERPROFILE '.dsh\dsh-runtimes'
	if (Test-Path $runtimes) {
		$list += @(Get-ChildItem $runtimes -Directory -ErrorAction SilentlyContinue |
			ForEach-Object { Join-Path $_.FullName 'dependencies\node\node.exe' })
	}
	$list += @(
		'C:\Program Files\nodejs\node.exe'
		(Join-Path $env:LOCALAPPDATA 'Programs\nodejs\node.exe')
		'C:\Programming\nodejs\node.exe'
	)
	$list = @($list | Where-Object { $_ -and (Test-Path $_) })
	if ($list.Count -eq 0) { throw '找不到 node.exe：请安装 Node.js，或把 tools\azure-patch.ps1 里的 Find-Node 候选改成实际位置。' }
	return $list[0]
}

function Get-DshProcesses {
	return @(Get-Process -Name $ProcessName -ErrorAction SilentlyContinue)
}

# 找一个含 resources\app.asar 的目录。
function Test-Install([string]$dir) {
	if ([string]::IsNullOrWhiteSpace($dir)) { return $false }
	return (Test-Path (Join-Path $dir 'resources\app.asar'))
}

# 注册表里登记过的安装位置（DisplayName 带 DeepSeek / dsh 的卸载项）。
# 不写死任何机器上的路径：用户把 DSH 装在哪儿，这里就能读到哪儿。
function Find-InstalledDirs {
	$found = New-Object System.Collections.Generic.List[string]
	$keys = @(
		'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*'
		'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*'
		'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*'
	)
	foreach ($key in $keys) {
		try {
			foreach ($item in (Get-ItemProperty -Path $key -ErrorAction SilentlyContinue)) {
				$name = [string]$item.DisplayName
				if ($name -notmatch 'DeepSeek|dsh') { continue }
				$location = [string]$item.InstallLocation
				if ($location) { $found.Add($location.Trim().Trim('"')) }
				$icon = [string]$item.DisplayIcon
				if ($icon) {
					$exe = ($icon -split ',')[0].Trim().Trim('"')
					if ($exe) { $found.Add((Split-Path -Parent $exe)) }
				}
			}
		} catch { }
	}
	return $found
}

function Resolve-InstallDir {
	if (Test-Install $InstallDir) { return (Resolve-Path $InstallDir).Path }

	# 1) 运行中的进程——最可靠
	foreach ($proc in (Get-DshProcesses)) {
		try {
			if ($proc.Path) {
				$dir = Split-Path -Parent $proc.Path
				if (Test-Install $dir) { return $dir }
			}
		} catch { }
	}

	# 2) 上次记住的路径
	if (Test-Path $cacheFile) {
		$cached = (Get-Content -LiteralPath $cacheFile -TotalCount 1).Trim()
		if (Test-Install $cached) { return $cached }
	}

	# 3) 注册表里登记过的位置
	foreach ($dir in (Find-InstalledDirs)) { if (Test-Install $dir) { return (Resolve-Path $dir).Path } }

	# 4) 常见安装位置（`C:\temp\Deeseek Agent` 只是历史位置，放最后一档兜底）
	$candidates = @(
		(Join-Path $env:LOCALAPPDATA 'Programs\@deepseek-ai\dsh-desktop'),
		(Join-Path $env:LOCALAPPDATA '@deepseek-ai\dsh-desktop'),
		(Join-Path $env:PROGRAMFILES '@deepseek-ai\dsh-desktop'),
		(Join-Path $env:LOCALAPPDATA 'Programs\DeepSeek Harness'),
		(Join-Path $env:PROGRAMFILES 'DeepSeek Harness'),
		'C:\temp\Deeseek Agent'
	)
	foreach ($dir in $candidates) { if (Test-Install $dir) { return $dir } }

	throw '找不到 DSH 安装目录（含 resources\app.asar 的那个文件夹）。请用 -InstallDir "C:\...\DeepSeek Harness" 指定。'
}

function Save-InstallDir([string]$dir) {
	try {
		if (-not (Test-Path $cacheDir)) { New-Item -ItemType Directory -Path $cacheDir -Force | Out-Null }
		Set-Content -LiteralPath $cacheFile -Value $dir -Encoding UTF8
	} catch { }
}

# 跑 node 并把它的输出按 UTF-8 读回来。
# 为什么要绕一趟文件：node 的输出永远是 UTF-8，而 PowerShell 5.1 在 GBK 控制台下会按 936
# 解码管道里的原生命令输出 —— 中文就成了「鏂扮増鍒犻櫎…」那种乱码（3.11.7 的用户截图）。
# 写进临时文件、再用 [IO.File]::ReadAllText(..., UTF8) 读，和代码页彻底无关。
function Invoke-Node([string]$scriptPath, [string[]]$argumentList = @()) {
	$outFile = Join-Path $env:TEMP ('dsh-azure-node-' + [guid]::NewGuid().ToString('n') + '.out')
	$errFile = "$outFile.err"
	try {
		$arguments = @($scriptPath) + $argumentList
		$proc = Start-Process -FilePath $node -ArgumentList $arguments -NoNewWindow -Wait -PassThru -RedirectStandardOutput $outFile -RedirectStandardError $errFile
		$lines = @()
		if (Test-Path $outFile) { $lines += ([IO.File]::ReadAllText($outFile, [Text.Encoding]::UTF8) -split "`r?`n") }
		if (Test-Path $errFile) {
			$errText = [IO.File]::ReadAllText($errFile, [Text.Encoding]::UTF8)
			if ($errText.Trim() -ne '') { $lines += ($errText -split "`r?`n") }
		}
		foreach ($line in $lines) { if ($line.Trim() -ne '') { Say $line } }
		return $proc.ExitCode
	} finally {
		Remove-Item $outFile -Force -ErrorAction SilentlyContinue
		Remove-Item $errFile -Force -ErrorAction SilentlyContinue
	}
}

# 直接按字节找两个桥的名字，比解析 status 的中文输出可靠。
function Test-Channels([string]$asar) {
	$js = @'
const fs = require("fs");
const target = process.env.AZURE_ASAR_TARGET;
if (!target) { console.error("AZURE_ASAR_TARGET 未设置"); process.exit(2); }
const text = fs.readFileSync(target).toString("latin1");
// 只认补丁自己的标记串：__DSH_* 这两个名字在未打补丁的 asar 里也不该出现，
// 但标记串在语义上更精确（它们只可能来自我们的补丁）。
const drag = text.includes("dsh-ext-drag-out:p1i");
const at = text.indexOf("dsh-ext-sdel:p3i");
// 3.11.0~3.11.4 的删除补丁用了 require —— main.js 是 ESM，那种代码注册不上 handler。
// 标记在、功能无，必须当成「没打」，否则 apply 会被「已存在」挡住，永远修不好。
const broken = at >= 0 && text.slice(at, at + 320).includes("require(");
const sdel = at >= 0 && !broken;
console.log(drag ? "drag=1" : "drag=0", broken ? "sdel=old" : (sdel ? "sdel=1" : "sdel=0"));
process.exit(drag && sdel ? 0 : 1);
'@
	$file = Join-Path $env:TEMP 'dsh-azure-check.js'
	Set-Content -LiteralPath $file -Value $js -Encoding UTF8
	$env:AZURE_ASAR_TARGET = $asar
	$out = & $node $file 2>&1
	$code = $LASTEXITCODE
	Remove-Item $file -Force -ErrorAction SilentlyContinue
	return @{ Ok = ($code -eq 0); Text = ($out | Out-String).Trim() }
}

# 等用户自己把 DSH 关掉。**这里绝不结束进程**：强杀可能丢掉正在跑的工作或没保存的草稿，
# 而「打开 / 关闭 DSH」对用户来说是很平常的动作，交给用户比替用户决定更安全。
function Wait-DshClosed {
	$procs = Get-DshProcesses
	if ($procs.Count -eq 0) { Say 'DSH 当前没在运行。'; return }
	Say ("DSH 正在运行（{0} 个进程）。" -f $procs.Count)
	Say ''
	Say '请现在从**托盘菜单「退出」**把 DSH 完全关掉（只关窗口不算），关好之后回到这个窗口按回车。'
	Say '本脚本**不会**替你结束 DSH；想放弃就按 Ctrl+C。'
	try {
		$null = Read-Host '关掉 DSH 后按回车继续'
	} catch {
		throw '拿不到键盘输入（脚本被重定向了？）。请先把 DSH 完全退出，再重跑本脚本。'
	}
	Start-Sleep -Milliseconds 400
	if ((Get-DshProcesses).Count -gt 0) {
		throw 'DSH 还在运行，什么都没改。请确认是从**托盘菜单「退出」**（不是只关窗口），然后再跑一次。'
	}
	Say 'DSH 已完全退出。'
}

function Start-Dsh([string]$dir, [string]$done = '补丁已就绪') {
	if (-not $Restart) {
		Say ''
		Say ("{0}。现在可以自己打开 DSH 了（脚本不会替你启动；下次想自动开就加 -Restart）。" -f $done)
		return
	}
	$exe = Join-Path $dir 'DeepSeek Harness.exe'
	if (-not (Test-Path $exe)) {
		$exe = (Get-ChildItem $dir -Filter '*.exe' | Where-Object { $_.Name -notlike 'Uninstall*' } | Select-Object -First 1 -ExpandProperty FullName)
	}
	if (-not $exe -or -not (Test-Path $exe)) { Say '找不到 DSH 的 exe，请你手动打开它。'; return }
	Say "重新打开 DSH：$exe"
	Start-Process -FilePath $exe
	Say '已启动。回到原来的会话继续即可。'
}

# == 主流程 ==
try {
	$node = Find-Node
	$dir = Resolve-InstallDir
	$asar = Join-Path $dir 'resources\app.asar'
	$backup = "$asar.bak-drag-out"
	Save-InstallDir $dir

	Say '===== 蔚蓝主题：桌面壳补丁 ====='
	Say "DSH 安装目录：$dir"
	Say "asar：$asar"
	Say ("备份：{0}" -f $(if (Test-Path $backup) { "$backup（存在）" } else { '尚无（第一次打补丁时会自动创建）' }))
	Say "node：$node"

	# 让 patch-desktop.mjs 也针对这个 asar（默认它指向真实安装位置）
	$env:DSH_ASAR = $asar
	$null = Invoke-Node (Join-Path $tools 'patch-desktop.mjs') @('status')
	$before = Test-Channels $asar
	Say "字节级自检：$($before.Text)"
	if ($before.Text -match 'sdel=old') {
		Say '检测到旧版删除补丁（用了 require，main.js 是 ESM，注册不上 handler）：本次 apply 会就地换掉它。'
	}

	if ($Action -eq 'Status' -or $DryRun) {
		Say ''
		if ($DryRun) { Say '（DryRun：到这里就停，不关 DSH、不写任何文件）' }
		return
	}

	if ($Action -eq 'Apply') {
		if ($before.Ok) {
			Say '两个通道都已存在，无需再打（没有改动，DSH 不用重开）。'
			return
		}
		Wait-DshClosed
		Say ''
		Say '-- 打补丁 --'
		$env:DSH_ASAR = $asar
		$applyCode = Invoke-Node (Join-Path $tools 'patch-desktop.mjs') @('apply')
		Say "apply 退出码：$applyCode"
		$after = Test-Channels $asar
		Say "打完之后：$($after.Text)"
		if ($applyCode -ne 0 -or -not $after.Ok) {
			Say '自检没过：不是两个通道都在。自动回滚，别把半成品留着。'
			$null = Invoke-Node (Join-Path $tools 'patch-desktop.mjs') @('restore')
			throw '补丁没打成功，已回滚到备份。把 tools\azure-patch.log 发我看看。'
		}
		Say '自检通过：两条通道都在。'
		Start-Dsh $dir '补丁已就绪'
		return
	}

	if ($Action -eq 'Restore') {
		if (-not (Test-Path $backup)) { throw "没有备份文件，无法还原：$backup" }
		if (-not $before.Ok) {
			Say '当前本来就没有补丁，无需还原（没有改动，DSH 不用重开）。'
			return
		}
		Wait-DshClosed
		Say ''
		Say '-- 还原 --'
		$env:DSH_ASAR = $asar
		$restoreCode = Invoke-Node (Join-Path $tools 'patch-desktop.mjs') @('restore')
		Say "restore 退出码：$restoreCode"
		$after = Test-Channels $asar
		Say "还原之后：$($after.Text)"
		if ($after.Ok) { throw '还原后自检发现补丁还在，请手动检查。' }
		$h1 = (Get-FileHash $asar -Algorithm SHA256).Hash
		$h2 = (Get-FileHash $backup -Algorithm SHA256).Hash
		if ($h1 -ne $h2) { throw "还原后哈希与备份不一致：`n  asar=$h1`n  备份=$h2" }
		Say '自检通过：补丁已清除，且 asar 与备份逐字节一致。'
		Start-Dsh $dir '已还原成原版'
	}
} catch {
	Say "出错了：$($_.Exception.Message)"
	$script:log.Add(($_ | Out-String))
} finally {
	Save-Log
	Write-Host ''
	Write-Host "日志：$logFile"
	if (-not $NoPause) {
		Write-Host '（按任意键关闭这个窗口）'
		try { $null = $Host.UI.RawUI.ReadKey('NoEcho,IncludeKeyDown') } catch { Start-Sleep -Seconds 30 }
	}
}
