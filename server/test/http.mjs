import { IncomingMessage, ServerResponse } from 'node:http';
import { PassThrough } from 'node:stream';
import { once } from 'node:events';

// Run the real Nest/Express pipeline without opening a listening socket.
export function client(app) {
  let cookie = '';
  return async (url, body, options = {}) => {
    const socket = new PassThrough();
    const req = new IncomingMessage(socket);
    const data = body === undefined ? null : JSON.stringify(body);
    req.url = url;
    req.method = data ? 'POST' : 'GET';
    req.headers = {
      host: 'localhost',
      cookie,
      ...(data && {
        'content-type': 'application/json',
        'content-length': String(Buffer.byteLength(data)),
        'x-home-page': '1',
      }),
      ...options,
    };
    req.complete = true;
    socket.setTimeout = socket.setNoDelay = socket.setKeepAlive = () => socket;
    req.push(data);
    if (data) req.push(null);
    const res = new ServerResponse(req);
    let output = '';
    socket.on('data', (chunk) => {
      output += chunk.toString();
    });
    res.assignSocket(socket);
    const finished = once(res, 'finish');
    app.getHttpServer().emit('request', req, res);
    if (url === '/api/events') {
      await new Promise((resolve) => setImmediate(resolve));
      return {
        read: () => output,
        close: () => {
          req.destroy();
          socket.destroy();
        },
      };
    }
    await finished;
    const set = [res.getHeader('set-cookie')].flat()[0];
    if (set) cookie = set.split(';')[0];
    const raw = output.split('\r\n\r\n')[1];
    socket.destroy();
    return {
      status: res.statusCode,
      data: res.getHeader('content-type')?.includes('json')
        ? JSON.parse(raw)
        : raw,
      set,
    };
  };
}
