$ErrorActionPreference = 'Stop'
$root = Join-Path $PSScriptRoot 'app/src/main/assets'
$models = @(
    @{ Directory = 'dot-lid'; Repo = 'CIIL/Anuvani-LID'; Revision = '3b9caa41c0a5ec5a09d38f3aecb2fa1dd6602531'; RemoteFile = 'mobile_inference/models/anuvani_lid.int8.onnx'; File = 'anuvani_lid.int8.onnx'; Hash = 'D787948F922BD699E1CBCBEEEB16BF830514EC138BBBB89B516DCCBC7283BBE5' }
    @{ Directory = 'dot-shruti'; Repo = 'Shruti'; Revision = 'e5d9f8a8c8fa34c11e64fd0b7f6c6f7f96634efe'; File = 'shruti.cact'; Hash = 'B189E954AAED4A9FD41ACBAD3AC05E486381E96325B22A4C695B9EA5153D7065' }
    @{ Directory = 'dot-shruti'; Repo = 'shruti-odia'; Revision = '3f1a0ab6ed58304cef3dfc1be02a25d6235dc333'; File = 'shruti-odia.cact'; Hash = 'E2818089ABBD521B2224C01EEC0D40E926673427D1ABB0F78C27EBCFEF71541D' }
    @{ Directory = 'dot-udgam'; Repo = 'Udgam-384M-Chat-GGUF'; Revision = 'e945ac70530981b0820060f2be16ef87ba37f864'; File = 'Udgam-384M-Chat-Q4_K_M.gguf'; Hash = '3E39E6509038D59408A677B30CDF75F3C6925AABD89F46245FBB88809A483B4F' }
)
foreach ($model in $models) {
    $folder = Join-Path $root $model.Directory
    $target = Join-Path $folder $model.File
    if ((Test-Path -LiteralPath $target) -and (Get-FileHash -LiteralPath $target).Hash -eq $model.Hash) {
        Write-Output "$($model.File) verified"
        continue
    }
    New-Item -ItemType Directory -Path $folder -Force | Out-Null
    $repo = if ($model.Repo -like "*/*") { $model.Repo } else { "udgamlabs/$($model.Repo)" }
    $remoteFile = if ($model.RemoteFile) { $model.RemoteFile } else { $model.File }
    $source = "https://huggingface.co/$repo/resolve/$($model.Revision)/$remoteFile"
    $temporary = "$target.part"
    try {
        Invoke-WebRequest -UseBasicParsing -Uri $source -OutFile $temporary
        if ((Get-FileHash -LiteralPath $temporary).Hash -ne $model.Hash) {
            throw "$($model.File) failed SHA-256 verification."
        }
        Move-Item -LiteralPath $temporary -Destination $target -Force
        Write-Output "$($model.File) downloaded and verified"
    } finally {
        if (Test-Path -LiteralPath $temporary) { Remove-Item -LiteralPath $temporary }
    }
}
