# 移除繁中 PDF 編輯器的傳送到捷徑與檔案關聯
$sendTo = [Environment]::GetFolderPath('SendTo')
Remove-Item (Join-Path $sendTo '繁中 PDF 編輯器.lnk') -ErrorAction SilentlyContinue
Remove-Item 'HKCU:\Software\Classes\PDFEditorTW.pdf' -Recurse -ErrorAction SilentlyContinue
Remove-ItemProperty -Path 'HKCU:\Software\Classes\.pdf\OpenWithProgids' -Name 'PDFEditorTW.pdf' -ErrorAction SilentlyContinue
Write-Host '已移除傳送到捷徑與檔案關聯。'
