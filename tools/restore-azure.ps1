#Requires -Version 5.1
<#
  还原 DSH 桌面壳补丁：拖出文件 + 删除会话。

  用法：双击 tools\restore-azure.bat（它只是把参数传给本脚本）。
        也可以手动跑：powershell -NoProfile -ExecutionPolicy Bypass -File tools\restore-azure.ps1

  参数：
    -DryRun    只检查备份、路径和当前状态，不关 DSH、不写 app.asar
    -Force     不等待，直接强制结束 DSH（默认是等你从托盘退出，最多 90 秒）
    -NoPause   跑完直接退出，不挂「按任意键」（脚本化调用时用）

  测试副本时可用环境变量 DSH_ASAR 指向副本；默认与补丁脚本相同。
  结果会写进 tools\restore-azure.log。
#>
[CmdletBinding()]
param(
	[switch]$DryRun,
	[switch]$Force,
	[switch]$NoPause
)

$ErrorActionPreference = 'Stop'
$asarPath = [Environment]::GetEnvironmentVariable('DSH_ASAR', 'Process')
if ([string]::IsNullOrWhiteSpace($asarPath)) {
	$asarPath = 'C:\temp\Deeseek Agent\resources\app.asar'
}
$asarPath = [IO.Path]::GetFullPath($asarPath)
$backupPath = "$asarPath.bak-drag-out"
$logFile = Join-Path $PSScriptRoot 'restore-azure.log'
$script:lines = New-Object System.Collections.Generic.List[string]
$script:exitCode = 1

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

function Show-Status([string]$node) {
	& $node (Join-Path $PSScriptRoot 'patch-desktop.mjs') status 2>&1 | ForEach-Object {
		$script:lines.Add([string]$_)
		Write-Host $_
	}
	if ($LASTEXITCODE -gt 1) { throw "status 退出码异常: $LASTEXITCODE" }
}

function Assert-DshClosed {
	$deadline = (Get-Date).AddSeconds(90)
	while ($null -ne (Get-DshProcess)) {
		if ((Get-Date) -ge $deadline) { throw 'DSH 仍在运行，还原没有执行。请手动退出后重跑本脚本。' }
		Start-Sleep -Milliseconds 700
	}
}

try {
	Say '== DSH 桌面壳还原：拖出文件 + 删除会话 =='
	$node = Find-Node
	Say "node: $node"
	Say "app.asar: $asarPath"
	Say "备份: $backupPath"

	if (-not (Test-Path -LiteralPath $backupPath -PathType Leaf)) {
		throw "没有备份：$backupPath。没有备份就无法还原。"
	}
	if (-not (Test-Path -LiteralPath $asarPath -PathType Leaf)) {
		throw "找不到 app.asar：$asarPath"
	}

	$backupHash = (Get-FileHash -LiteralPath $backupPath -Algorithm SHA256).Hash
	Say "备份 SHA256: $backupHash"
	Show-Status $node

	$dsh = Get-DshProcess
	$exe = $null
	if ($null -ne $dsh) {
		try { $exe = $dsh.Path } catch { $exe = $null }
		Say "DSH 正在运行（PID $($dsh.Id)）" + $(if ($exe) { "：$exe" } else { '（拿不到 exe 路径，还原后需要你手动打开）' })
	} else {
		Say 'DSH 当前没在运行。'
	}

	if ($DryRun) {
		Say '-- DryRun：检查完成，不关 DSH、不写 app.asar --'
		$script:exitCode = 0
		exit 0
	}

	if ($null -ne $dsh) {
		if (-not $Force) {
			Say ''
			Say '请现在从托盘菜单「退出」把 DSH 完全关掉（关窗口不算）。'
			Say '本脚本最多等 90 秒；等不到会强制结束进程。'
			Assert-DshClosed
		} else {
			Say '强制结束 DSH…'
			Stop-Process -Name 'DeepSeek Harness' -Force -ErrorAction SilentlyContinue
			Assert-DshClosed
		}
		Say 'DSH 已完全退出。'
	}

	Say ''
	Say '-- 从备份还原 app.asar --'
	Copy-Item -LiteralPath $backupPath -Destination $asarPath -Force
	$restoredHash = (Get-FileHash -LiteralPath $asarPath -Algorithm SHA256).Hash
	if ($restoredHash -ne $backupHash) {
		throw "复核失败：还原后的 SHA256 与备份不一致（$restoredHash）。"
	}
	Say "还原后 SHA256: $restoredHash"
	Say '复核通过：还原文件与备份逐字节一致。'
	Show-Status $node

	Say ''
	if ($null -ne $exe -and (Test-Path -LiteralPath $exe -PathType Leaf)) {
		Say "重新打开 DSH：$exe"
		Start-Process -FilePath $exe
		Say '已启动。回到原来的会话继续即可（本会话没有丢，只是刚才被关了一次）。'
	} else {
		Say '拿不到 DSH 的 exe 路径，请你自己打开 DSH。'
	}
	$script:exitCode = 0
	exit 0
} catch {
	Say "出错了：$($_.Exception.Message)"
	$script:lines.Add(($_ | Out-String))
	Say '还原未成功完成，**没有**自动重开 DSH。'
} finally {
	Save-Log
	Write-Host ''
	Write-Host "日志已写入：$logFile"
	if (-not $NoPause) {
		Write-Host '（按任意键关闭这个窗口）'
		try { $null = $Host.UI.RawUI.ReadKey('NoEcho,IncludeKeyDown') } catch { Start-Sleep -Seconds 30 }
	}
}
exit $script:exitCode
