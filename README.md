# Folha CTT

Ferramenta em TypeScript, React e Tailwind CSS para preparar lotes de etiquetas em folhas A4 autocolantes com três posições de **210 × 99 mm**, sem intervalos. Aplicação estática preparada para a Vercel, com processamento dos PDFs no navegador.

## Utilização

1. Adicione ou arraste os PDFs de transporte emitidos pelos CTT.
2. Confira a lista, os avisos e a pré-visualização. Pode remover ou reordenar etiquetas.
3. Escolha a primeira posição livre da folha: superior, central ou inferior. As posições anteriores ficam vazias apenas na primeira folha.
4. Descarregue o PDF ou abra-o para imprimir.

Os códigos repetidos são detetados, para evitar adicionar a mesma encomenda duas vezes. PDFs ou páginas não reconhecidos são apresentados nos avisos; não são impressos silenciosamente.

## Impressão

Use papel A4, orientação vertical e **tamanho real / 100%**. Desative ajustar à página e impressão sem margens. Primeiro imprima a folha de calibração em papel normal: a régua deve medir 100 mm. Compare as divisões com a folha autocolante.

Os ajustes permitem deslocar o conteúdo até 2 mm em cada direção. Valores positivos movem para a direita e para baixo. Uma escala errada não se corrige apenas deslocando a impressão. A ferramenta não controla o driver da Epson e não envia trabalhos para a impressora automaticamente.

## Formatos

- **Original:** conserva a etiqueta inteira e as proporções. As áreas brancas laterais resultam da diferença entre o formato original e a posição autocolante.
- **Largo — experimental:** reorganiza os blocos para aproveitar a largura. Mantém o código de barras e a marca de porte à escala do documento original. A aceitação deste arranjo não foi confirmada pelos CTT; confirme antes de o usar em envios reais.

A leitura digital do código de barras não substitui a confirmação da validade postal nem um teste físico de impressão.

## Compatibilidade e limites

Esta versão reconhece o modelo A4 de **Correio Registado / Pago online** usado no desenvolvimento, com texto extraível e posições de elementos conhecidas. A identificação valida dimensões, orientação e âncoras de texto; um código de envio isolado não basta para aceitar um PDF.

PDFs digitalizados, protegidos, etiquetas CTT Expresso, modelos diferentes ou alterações futuras do CTT podem não ser reconhecidos. Esta aplicação não emite portes, selos ou códigos de envio. Cada encomenda precisa do seu PDF válido emitido pelos CTT.

Destina-se a navegadores atuais em Windows e macOS, preferencialmente Chrome ou Edge. PDF.js legacy considera Safari 18+ maioritariamente suportado; não foi realizado um teste nativo num iMac. Consulte a [compatibilidade do PDF.js](https://github.com/mozilla/pdf.js/wiki/Frequently-Asked-Questions#faq-support).

## Privacidade

PDFs, moradas e códigos são processados na memória do navegador. Não há servidor de processamento, envio de ficheiros, contas, telemetria ou persistência desses dados. Apenas as preferências de impressão podem ser guardadas em `localStorage`.

Fechar ou recarregar limpa a lista. Os documentos descarregados ficam no computador. A Vercel serve os ficheiros estáticos da aplicação; a navegação ao site tem os registos de acesso normais do alojamento. Não há PDFs de clientes neste repositório.

O recorte no PDF exportado é visual: os conteúdos originais incorporados não são anonimizados ou expurgados. Não utilize a aplicação para ocultar informação sensível de um documento.

## Desenvolvimento

Requer Node.js 24 ou superior e npm.

```bash
npm ci
npm run dev
```

Verificações e produção:

```bash
npm test
npm run check
npm run build
npm run preview
```

- React + TypeScript: interface e estado da fila.
- Tailwind CSS: apresentação responsiva.
- PDF.js: identificação e pré-visualização de PDFs.
- pdf-lib: composição vetorial, preservando fontes e elementos originais.
- Vite: desenvolvimento e build estático para `dist/`.

## Vercel

Importe este repositório com o preset **Vite**. A raiz é a pasta do repositório; `vercel.json` define `npm ci`, `npm run build` e `dist`. Não são necessárias variáveis de ambiente, tokens no código, base de dados ou funções de servidor.

O ficheiro de configuração inclui cabeçalhos de segurança. O worker de PDF.js e as bibliotecas são servidos com a aplicação; não dependem de uma CDN externa.

## Componentes de terceiros

PDF.js usa a licença Apache-2.0; React, Tailwind CSS, Vite e pdf-lib usam licenças MIT. As dependências e versões encontram-se em `package-lock.json`; os avisos relevantes são preservados pelo build. Aplicação independente, sem afiliação aos CTT ou à Epson.
