# Como publicar e instalar o Arquivo DHO FSA (PWA) no iPhone

Esta versão Web App (PWA) foi preparada em **HTML, CSS e JavaScript estático 100% offline** (incluindo o motor de OCR local e o compactador `.xlsx`). Para que o Safari do iPhone libere a instalação na Tela de Início, a câmera/OCR e o modo offline completo, basta hospedar a pasta `D:\Projetos\Arquivo-DHO-FSA-PWA` em **HTTPS gratuito**.

---

## Opção 1 (Mais rápida — 2 minutos, sem Git): Cloudflare Pages

1. Acesse [dash.cloudflare.com](https://dash.cloudflare.com/) e crie/entre em sua conta gratuita.
2. No menu lateral, clique em **Workers & Pages** → **Create** → aba **Pages** → **Upload assets** (Direct Upload).
3. Dê um nome ao projeto (ex.: `arquivo-dho-fsa`) e clique em **Create project**.
4. Arraste a pasta inteira `D:\Projetos\Arquivo-DHO-FSA-PWA` (contendo `index.html`, `manifest.json`, `service-worker.js`, `css/`, `js/`, `icons/` e `vendor/`) para a área de upload.
5. Clique em **Deploy site**.
6. Em poucos segundos, você receberá um endereço HTTPS pronto, como `https://arquivo-dho-fsa.pages.dev`.

---

## Opção 2 (Gratuita via Git): GitHub Pages

1. Crie um repositório no [github.com](https://github.com/) (ex.: `arquivo-dho-fsa-pwa`).
2. Envie todos os arquivos de `D:\Projetos\Arquivo-DHO-FSA-PWA` para a raiz da branch `main` (o arquivo `index.html` precisa ficar na raiz).
3. No repositório, abra **Settings** → **Pages**.
4. Em **Build and deployment**, selecione **Source: Deploy from a branch**, escolha a branch `main` e a pasta `/ (root)`, e clique em **Save**.
5. Aguarde ~1 minuto e acesse o endereço HTTPS gerado: `https://SEU-USUARIO.github.io/arquivo-dho-fsa-pwa/`.

---

## Como instalar na Tela de Início do iPhone (Safari)

> **Importante:** no iOS, use o navegador **Safari** (o Chrome no iPhone não instala PWAs completos).

1. Abra o endereço HTTPS publicado no **Safari** do iPhone.
2. Aguarde ~5 segundos na primeira abertura (enquanto o Service Worker grava os arquivos e o modelo de OCR offline no cache do aparelho).
3. Toque no botão **Compartilhar** (quadrado com seta para cima, na barra inferior do Safari).
4. Role para baixo e toque em **Adicionar à Tela de Início** (*Add to Home Screen*).
5. Confirme o nome **Arquivo DHO** e toque em **Adicionar**.
6. Pronto! O aplicativo aparecerá com o mesmo ícone minimalista do Android e abrirá em tela cheia, funcionando **100% offline** mesmo em Modo Avião.

---

## Como trazer seus dados do tablet Android para o iPhone

1. No tablet Android (**Arquivo DHO FSA 2.2.0-final**), abra **Backup e exportação** → **Criar backup criptografado** e salve o arquivo `.asb` com uma senha de pelo menos 8 caracteres.
2. Envie o arquivo `.asb` para o iPhone (AirDrop, cabo, pendrive, e-mail interno ou iCloud Drive) e salve no aplicativo **Arquivos** do iPhone.
3. No iPhone, abra o **Arquivo DHO FSA** → menu **☰** → **Backup e exportação** → **Restaurar backup (.asb v1–v4)**.
4. Selecione o arquivo `.asb` no app **Arquivos**, informe a mesma senha e confirme.
5. Todos os colaboradores, 34 gavetas, movimentações, retiradas abertas, **★ Atenção**, Histórico, Auditorias, usuários/PINs e marcações globais (**Encontrada** / classificações / observações) serão restaurados com paridade total.

---

## Dicas de uso no iPhone

- **Texto ao Vivo (nativo do iOS):** na **Consulta múltipla**, toque duas vezes dentro da caixa de matrículas e escolha **Escanear Texto** (ícone de câmera no menu do iOS) para apontar a câmera direto para listas impressas — além do botão **📷 Câmera / OCR** offline integrado (que também cruza nomes e alerta homônimos).
- **Backup periódico:** como o Safari pode limpar dados de sites que ficam meses sem abrir, crie backups `.asb` regulares em **Backup e exportação** e salve no app **Arquivos**.
