# Uptime

A management game: you run a small hosting company. Build your server room, sign clients, fix what breaks, and try not to go under.

**[▶ Play in the browser](https://lennyblk.github.io/uptime/)**

<p align="center">
  <img src="docs/preview.gif" width="720" alt="Uptime gameplay">
</p>

## In the game

- **Server room**: racks, web, storage and compute servers, cooling, power. Too many kW or too much heat costs you.
- **Shop**: build servers part by part (processor, memory, disks, power supply), and refit the ones already in place.
- **Contracts**: offers to accept, refuse or haggle. Four client sizes, from small shops to multinationals, open as you grow.
- **Crypto mining**: spare racks mine on a live market with candlestick charts. It never pays as much as a client.
- **AI platforms**: launch your own AIs (text, images, compute, voice), train them on your racks and sell subscriptions.
- **Team**: technicians, support, buyers, assemblers, marketing and web developers, each with skills, fatigue and levels.
- **Network**: a cable per rack, switches, bandwidth and latency; place and order your servers with care.
- **Breakdowns**: clients write to you; find the machine, then restart it or replace the part.
- **Events**: heatwave, power cut, DDoS attack (stopped by firewalls), traffic spike.
- **Investments**: monitoring, auto restart, auto support, UPS, anti-DDoS.
- **Goals**: milestones with rewards.
- **Game over**: cash below zero, or reputation down to 10%.

English and French, a tutorial on the first game, saved in the browser or to a file on your computer.

## Run it locally

Node 22.

```bash
npm install
npm run dev
```

Then open http://localhost:5173. With Docker: `docker compose up`.

## Controls

| Key | Action |
|---|---|
| `S` / `Esc` | select |
| `C` | move |
| `V` | lay a cable |
| `X` | demolish |
| `Space` | pause |

## Development

```bash
npm test
npm run build
```

TypeScript, Vite and Canvas 2D, no runtime dependencies. The simulation (`src/sim`) knows nothing about the display; the game's numbers live in `src/data`.

## Contributing

Pull requests are welcome: bug fixes, balance, new events or equipment, translations, UI. An issue with what you saw while playing helps just as much.

1. Fork the repository and create a branch.
2. `npm install`, then `npm run dev`.
3. Before opening the pull request, `npm test` and `npm run build` must pass.
4. Say what changes for the player. A screenshot or a short GIF helps for anything visible.

For a large change, open an issue first so we can talk about it.

Where things are:

| To change | Look in |
|---|---|
| Prices, capacities, event frequency and other balance numbers | `src/data` |
| Game rules | `src/sim`, with a test in `tests/sim` |
| On-screen text | `src/i18n`: `fr.ts` and `en.ts` need the same keys |
| Drawing of the room | `src/render` |
| Panels, menus, tutorial | `src/ui` |

## License

[MIT](LICENSE)
