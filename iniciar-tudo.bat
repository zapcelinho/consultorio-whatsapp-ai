@echo off
REM Abre os 3 processos necessarios para o sistema funcionar, cada um em
REM sua propria janela do PowerShell. So dar 2 cliques nesse arquivo.
REM
REM Ajuste a URL do ngrok abaixo se ela mudar no futuro (hoje esta fixa em
REM collar-ether-remover.ngrok-free.dev).

cd /d "%~dp0"

echo Abrindo servidor do WhatsApp/Claude...
start "Servidor WhatsApp" powershell -NoExit -Command "npm run dev"

timeout /t 2 /nobreak >nul

echo Abrindo tunel ngrok...
start "Ngrok" powershell -NoExit -Command "ngrok http --url https://collar-ether-remover.ngrok-free.dev 3000"

timeout /t 2 /nobreak >nul

echo Abrindo painel administrativo...
start "Painel Admin" powershell -NoExit -Command "npm run admin"

timeout /t 3 /nobreak >nul

echo Abrindo o painel no navegador...
start "" "http://localhost:4001"

echo.
echo Tudo iniciado! Voce deve ver 3 janelas de PowerShell abertas.
timeout /t 3 /nobreak >nul
exit
