---
"@rubrica/core": minor
---

As imagens do Convex Storage passam a ser baixadas e otimizadas no build (WebP até 1600px, variante de 800px para `srcset` e JPG de 1200px para `og:image` e RSS) e servidas de `/_astro/media/`, com cache incremental em `node_modules/.cache/rubrica-media`. SVG e GIF são copiados sem conversão; vídeo e PDF seguem no Convex. Cada imagem tem retry com espera crescente, e a falha de uma mantém a URL original sem quebrar o build. Novo: `srcSet` e `shareUrl` em `RawImage`, `srcSet` e `shareSrc` em `ResolvedImage` (aditivos).
