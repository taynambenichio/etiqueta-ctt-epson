# Folha CTT

Ferramenta em TypeScript, React e Tailwind CSS para preparar lotes de etiquetas em folhas A4 autocolantes com três posições de **210 × 99 mm**, sem intervalos. Aplicação estática preparada para a Vercel, com processamento dos PDFs no navegador.

## Utilização

1. Adicione ou arraste os PDFs de transporte emitidos pelos CTT.
2. Confira a lista, os avisos e a pré-visualização. Pode remover ou reordenar etiquetas.
3. Em **Início da disposição automática**, escolha a primeira posição livre da folha: superior, central ou inferior. As posições anteriores ficam vazias apenas na primeira folha.
4. Na pré-visualização, arraste a etiqueta até ao retângulo que pretende utilizar. A etiqueta encaixa na posição, respeitando os cortes da folha. Uma posição vazia recebe a etiqueta; uma posição ocupada troca as duas etiquetas. Também pode clicar na etiqueta e no destino, ou usar Tab e Enter no teclado. Com duas etiquetas, pode deixar o retângulo central vazio. Soltar fora da folha cancela o movimento; entre folhas, use a seleção por clique e os botões de navegação.
5. Navegue entre as folhas para conferir a disposição. As posições vazias escolhidas permanecem vazias no PDF. Remover uma etiqueta mantém as posições das restantes; novos PDFs são colocados depois da última posição ocupada. Alterar o início ou clicar em **Dispor automaticamente** volta a organizar a fila consecutivamente.
6. Descarregue o PDF ou abra-o para imprimir. Escolha uma página por folha e uma cópia: o PDF já contém até três encomendas diferentes em cada página A4.

Os códigos repetidos são detetados, para evitar adicionar a mesma encomenda duas vezes. PDFs ou páginas não reconhecidos são apresentados nos avisos; não são impressos silenciosamente.

Nomes de ficheiros com erros de codificação recuperáveis, como `RÃ³tulo`, são apresentados como `Rótulo`. Esta correção é apenas visual: não renomeia o ficheiro no computador nem modifica o conteúdo do PDF.

## Impressão

Use papel A4, orientação vertical e **tamanho real / 100%**. Desative ajustar à página e impressão sem margens. Primeiro imprima a folha de calibração em papel normal: a régua deve medir 100 mm. Compare as divisões com a folha autocolante.

Os ajustes permitem deslocar o conteúdo até 2 mm em cada direção. Valores positivos movem para a direita e para baixo. Uma escala errada não se corrige apenas deslocando a impressão. A ferramenta não controla o driver da Epson e não envia trabalhos para a impressora automaticamente.

## Qualidade

A exportação incorpora os elementos do PDF original: o texto, as fontes, os códigos de barras e as imagens existentes. As etiquetas não são convertidas para JPG, capturas de ecrã ou uma imagem de impressão com DPI fixo. Os elementos vetoriais mantêm-se vetoriais e as imagens de origem não são reamostradas.

A pré-visualização usa uma imagem de maior resolução apenas para o ecrã. Essa imagem nunca é usada para gerar o PDF final. Para imprimir, use **Descarregar PDF** ou **Abrir PDF para imprimir**, conservando a escala de 100%. A ferramenta preserva a qualidade disponível no original; a nitidez física também depende da impressora, da tinta, do papel e das opções do controlador.

## Formatos

- **Original:** conserva a etiqueta inteira e as proporções. As áreas brancas laterais resultam da diferença entre o formato original e a posição autocolante.
- **Largo — experimental:** reorganiza os blocos para aproveitar a largura. Mantém o código de barras e a marca de porte à escala do documento original. A aceitação deste arranjo não foi confirmada pelos CTT; confirme antes de o usar em envios reais.

No formato largo, o código de barras é o elemento original incorporado no PDF, com a mesma informação e escala de 100%; não é gerado um novo código. Os blocos do remetente e do destinatário também vêm diretamente do PDF, com os mesmos nomes, moradas e códigos postais. São reposicionados e ampliados para 120% e 130%, respetivamente, para aproveitar a largura e facilitar a leitura. A aplicação não transcreve, corrige nem reescreve estes dados.

O termo experimental refere-se à alteração da apresentação postal. Para conservar a apresentação emitida pelos CTT, escolha **Original CTT**. Para utilizar o formato largo em envios, confirme primeiro a aceitação dessa disposição com os CTT e verifique uma impressão física.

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
