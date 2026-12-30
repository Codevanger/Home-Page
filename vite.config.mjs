function installClock(server) {
  server.middlewares.use('/api/time', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ now: Date.now() }));
  });
}

export default {
  plugins: [
    {
      name: 'radio-clock',
      configureServer: installClock,
      configurePreviewServer: installClock,
    },
  ],
};
