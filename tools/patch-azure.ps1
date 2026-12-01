#Requires -Version 5.1
<#
  给 DSH 桌面壳打补丁：拖出文件 + 删除会话，两个通道一起。

  为什么要有这个脚本（而不是让你手动关 DSH、再手动敲命令）：
  这个 Agent 会话本身跑在 DSH 里 —— DSH 一退出，它就没法继续操作了。
  所以「关掉 DSH → 打补丁 → 重新打开」这三步必须由一个 DSH 之外的进程一次做完，
  这个脚本就是那个进程。

  用法：双击 tools\patch-azure.bat（它只是把参数传给本脚本）。
        也可以手动跑：powershell -NoProfile -ExecutionPolicy Bypass -File tools\patch-azure.ps1

  参数：
    -DryRun    只做检查，不关 DSH、不写 app.asar（用来确认路径与 node 找得到）
    -Force     不等待，直接强杀 DSH（默认是等你从托盘退出，最多 90 秒）
    -NoPause   跑完直接退出，不挂「按任意键」（脚本化调用时用）

  结果会写进 tools\patch-azure.log，DSH 重开后可以据此排查。
#>
[CmdletBinding()]
param(
	[switch]$DryRun,
	[switch]$Force,
	[switch]$NoPause
)

$ErrorActionPreference = 'Stop'
$project = Split-Path -Parent $PSScriptRoot
$logFile = Join-Path $PSScriptRoot 'patch-azure.log'
$script:lines = New-Object System.Collections.Generic.List[string]

function Say([string]$text) {
	$line = "[{0}] {1}" -f (Get-Date -Format 'HH:mm:ss'), $text
	$script:lines.Add($line)
	Write-Host $text
}

function Save-Log {
	try { Set-Content -LiteralPath $logFile -Value $script:lines -Encoding UTF8 } catch { }
}

function Find-Node {
	$candidates = @(
		(Get-Command node -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty Source),
		'C:\Programming\nodejs\node.exe'
	) | Where-Object { $_ -and (Test-Path $_) }
	if ($candidates.Count -eq 0) { throw '找不到 node.exe：请装 Node.js，或把本脚本里的路径改成 node 的实际位置。' }
	return $candidates[0]
}

function Get-DshProcess {
	return Get-Process -Name 'DeepSeek Harness' -ErrorAction SilentlyContinue | Select-Object -First 1
}

try {
	Say '== DSH 桌面壳补丁：拖出文件 + 删除会话 =='
	$node = Find-Node
	Say "node: $node"

	$dsh = Get-DshProcess
	$exe = $null
	if ($null -ne $dsh) {
		try { $exe = $dsh.Path } catch { $exe = $null }
		Say "DSH 正在运行（PID $($dsh.Id)）" + $(if ($exe) { "：$exe" } else { '（拿不到 exe 路径，重开后需要你手动打开）' })
	} else {
		Say 'DSH 当前没在运行。'
	}

	if ($DryRun) {
		Say '-- DryRun：到这里就停，不关 DSH、不写 app.asar --'
		& $node (Join-Path $PSScriptRoot 'patch-desktop.mjs') status
		Save-Log
		exit 0
	}

	# 1) 关掉 DSH
	if ($null -ne $dsh) {
		if (-not $Force) {
			Say ''
			Say '请现在从托盘菜单「退出」把 DSH 完全关掉（关窗口不算）。'
			Say '本脚本最多等 90 秒；等不到会强制结束进程。'
			$deadline = (Get-Date).AddSeconds(90)
			while ((Get-Date) -lt $deadline) {
				if ($null -eq (Get-DshProcess)) { break }
				Start-Sleep -Milliseconds 700
			}
		}
		if ($null -ne (Get-DshProcess)) {
			Say 'DSH 还没退出，强制结束进程…'
			Stop-Process -Name 'DeepSeek Harness' -Force -ErrorAction SilentlyContinue
			Start-Sleep -Seconds 3
		}
		if ($null -ne (Get-DshProcess)) { throw 'DSH 仍在运行，补丁没有打。请手动退出后重跑本脚本。' }
		Say 'DSH 已完全退出。'
	}

	# 2) 打补丁
	Say ''
	Say '-- 打补丁 --'
	& $node (Join-Path $PSScriptRoot 'patch-desktop.mjs') apply 2>&1 | ForEach-Object {
		$script:lines.Add([string]$_)
		Write-Host $_
	}
	$code = $LASTEXITCODE
	Say "apply 退出码: $code"
	Say ''
	& $node (Join-Path $PSScriptRoot 'patch-desktop.mjs') status 2>&1 | ForEach-Object {
		$script:lines.Add([string]$_)
		Write-Host $_
	}

	# 3) 把 DSH 拉起来
	Say ''
	if ($null -ne $exe -and (Test-Path $exe) -and $code -eq 0) {
		Say "重新打开 DSH：$exe"
		Start-Process -FilePath $exe
		Say '已启动。等它起来后，回到原来的会话继续即可（本会话没有丢，只是刚才被关了一次）。'
	} elseif ($code -ne 0) {
		Say '补丁没成功，**没有**自动重开 DSH。'
		Say '回滚：双击 tools\restore-drag-out.bat，或跑 node tools\patch-desktop.mjs restore。'
	} else {
		Say '拿不到 DSH 的 exe 路径，请你自己打开 DSH。'
	}
} catch {
	Say "出错了：$($_.Exception.Message)"
	$script:lines.Add(($_ | Out-String))
} finally {
	Save-Log
	Write-Host ''
	Write-Host "日志已写入：$logFile"
	if (-not $NoPause) {
		Write-Host '（按任意键关闭这个窗口）'
		try { $null = $Host.UI.RawUI.ReadKey('NoEcho,IncludeKeyDown') } catch { Start-Sleep -Seconds 30 }
	}
}
