# Rota Neon

Web app de navegação com visual neon escuro, inspirado em HUD de jogo de corrida.
Roda no Safari do iPhone e pode ser adicionado à tela inicial como app.

## O que faz

- Busca de destino (Photon / OpenStreetMap) com lista de recentes
- Rota com instruções curva a curva em português, por voz e na tela
- Recalcula a rota quando você sai do caminho
- HUD: velocímetro, placa de limite da via, chegada, tempo e km restantes
- Alerta de radar (velocidade, velocidade média, semáforo) com bipe, voz e
  moldura vermelha quando você está acima do limite do radar
- Mapa 3D escuro com rota em neon, segue a direção do carro
- Modo SIMULAR: percorre a rota sozinho (x1, x2, x4) para testar sem dirigir
- Mantém a tela ligada durante a rota (Screen Wake Lock, quando o iOS suportar)

## Fontes de dados (gratuitas, sem chave)

| Função | Serviço |
| --- | --- |
| Mapa | OpenFreeMap (tiles.openfreemap.org), dados OpenStreetMap |
| Rota | Servidor demo do OSRM (router.project-osrm.org) |
| Busca | Photon (photon.komoot.io) |
| Radares e limite | Overpass API (overpass-api.de), dados OpenStreetMap |

Limitações conhecidas:

- O servidor demo do OSRM é para uso leve e não tem garantia de disponibilidade.
  Não considera trânsito em tempo real.
- Radares e limites dependem do que está cadastrado no OpenStreetMap. Pode faltar
  radar ou haver radar desativado. Não substitui a sinalização da via.
- Web app no iPhone para de receber GPS com a tela apagada ou com o app em
  segundo plano.
- Não aparece no CarPlay. CarPlay exige app nativo iOS (fase 2).

## Rodar no computador

```
npm test             # testes da lógica de navegação
python3 -m http.server 8080
```

Abra `http://localhost:8080`. Sem GPS, use o modo demonstração:
`http://localhost:8080/?demo=-46.6333,-23.5505;-46.6560,-23.5614&nome=Paulista`

## Usar no iPhone

O GPS do navegador só funciona em HTTPS. Publique a pasta `rota-neon/` em um
host com HTTPS (por exemplo GitHub Pages), abra no Safari, toque em
Compartilhar > Adicionar à Tela de Início.

## Estrutura

- `js/geo.js` geometria (distância, rumo, projeção na rota)
- `js/nav.js` rota, progresso, instruções em pt-BR, alertas de radar
- `js/services.js` chamadas aos serviços externos
- `js/style.js` estilo neon do mapa
- `js/sim.js` simulador de direção
- `js/app.js` interface e integração
- `vendor/` MapLibre GL JS 4.7.1 (licença BSD-3, ver LICENSE.txt)
