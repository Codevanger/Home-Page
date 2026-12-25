# My homepage

It's small, but honest work

## Run the site

Use Node.js 22.18+ and npm. From the repository root, install both packages and build the client and the NestJS server.

```sh
npm ci
npm ci --prefix server
npm run build:all
npm start
```

Open [the site](http://127.0.0.1:3100). For frontend development run `npm run dev` in a second terminal. Vite proxies `/api` to the same Nest process on port 3100. Run `npm test` and `npm --prefix server test` to test ranking, audio, clock synchronization and the chat API.

## Deployment

Run one Nest process behind HTTPS. It serves the production `dist/` directory and the API on the same origin. Set `NODE_ENV=production` for secure cookies. The defaults are `HOST=127.0.0.1`, `PORT=3100` and `CHAT_DB=server/data/chat.sqlite` (relative to the project root by default). Keep the database directory on persistent storage outside the static directory. Use an absolute path for a custom `CHAT_DB`.

If a separate web server already serves the frontend, forward `/api/` to Nest, preserving the path. Disable response buffering for `/api/events` and allow idle periods over 20 seconds. Set `TRUST_PROXY=1` only behind a local proxy that overwrites forwarded headers. A static upload alone cannot run the chat API or provide the shared clock.

## Desktop apps

- **Messenger** assigns each browser a nine-digit UIN. A salted browser digest suggests the first number. SQLite resolves collisions. A separate HttpOnly cookie grants inbox access. Clearing the cookie loses access to the previous account. Names, UINs and online status are public to other visitors. Message history is stored in SQLite. An open site tab counts as online even when Messenger is minimized.
- **Vanger Radio** starts on Play. Every browser synthesizes the same four-bar phrases from server time in a Web Worker. Pause stops local audio and Play rejoins the live position. Closing the window stops playback. A local clock fallback is labeled LOCAL.
- **Resume** reads the GitHub API, then the raw GitHub URL, then the bundled `resume-source/resume.json`. BM25F weights skills, job titles and descriptions separately. English and Russian evidence share one index. The match percentage shows coverage of recognized skills and roles. PDF compression reuses the ranking, and the full download keeps the source order.

## License

The Windows XP name, artwork, trademark are surely property of Microsoft.
It is not affiliated with and has not been approved by Microsoft.

## Resume themes

The resume is generated with [Pro](https://www.npmjs.com/package/jsonresume-theme-pro), licensed under MIT. Pro includes Source Serif 4 under the [SIL Open Font License 1.1](https://github.com/adobe-fonts/source-serif/blob/release/LICENSE.md). Themes, PDF libraries and fonts are loaded from pinned CDN URLs.

[Even](https://github.com/rbardini/jsonresume-theme-even) by Rafael Bardini is also included as an alternative renderer, licensed under MIT.
