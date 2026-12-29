@echo off
where /q uv.exe || (
    echo Install uv from https://docs.astral.sh/uv/getting-started/installation/ and try again.
    pause
    exit /b 1
)

echo Starting Prompt Editor. Keep this window open while you use the app.
rem Resolve .env, prompts and logs beside this file, even when a shortcut starts elsewhere.
rem https://docs.astral.sh/uv/reference/cli/#uv-run--directory
uv run --directory "%~dp0." prompt-editor

rem Leave startup errors on screen when launched from File Explorer.
if errorlevel 1 (
    pause
    exit /b %errorlevel%
)
