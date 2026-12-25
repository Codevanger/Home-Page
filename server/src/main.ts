import 'reflect-metadata';
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  MessageEvent,
  Module,
  Param,
  Post,
  Query,
  Req,
  Res,
  Sse,
  UnauthorizedException,
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { NextFunction, Request, Response } from 'express';
import { resolve } from 'node:path';
import { Observable, Subject } from 'rxjs';
import { Store } from './store';

function cookie(req: Request) {
  return req.headers.cookie?.match(
    /(?:^|;\s*)hp_session=([a-f0-9]{64})(?:;|$)/,
  )?.[1];
}

function validId(value: unknown) {
  if (!Number.isSafeInteger(value) || Number(value) <= 0)
    throw new BadRequestException();
  return Number(value);
}

function peerId(raw: string, me: number) {
  if (!/^[1-9]\d{8}$/.test(raw) || Number(raw) === me)
    throw new BadRequestException();
  return Number(raw);
}

@Controller('api')
class LiveController {
  private readonly updates = new Subject<{
    target?: number;
    peer?: number;
    read?: boolean;
    incoming?: boolean;
  }>();

  constructor(private readonly store: Store) {}

  private me(req: Request) {
    const token = cookie(req);
    const user = token && this.store.session(token);
    if (!user) throw new UnauthorizedException();
    return user.uin;
  }

  @Get('time')
  time() {
    return { now: Date.now() };
  }

  @Post('session')
  session(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Body('footprint') footprint: unknown,
  ) {
    let token = cookie(req);
    let user = token ? this.store.session(token) : undefined;
    if (!user) {
      if (typeof footprint !== 'string' || !/^[a-f0-9]{64}$/.test(footprint))
        throw new BadRequestException();
      ({ token, user } = this.store.register(footprint));
    }
    res.cookie('hp_session', token, {
      path: '/api',
      httpOnly: true,
      sameSite: 'strict',
      secure: req.secure || process.env.NODE_ENV === 'production',
      maxAge: 365 * 86400000,
    });
    return user;
  }

  @Post('profile')
  profile(@Req() req: Request, @Body('name') value: unknown) {
    const uin = this.me(req);
    const name = typeof value === 'string' ? value.trim().normalize('NFC') : '';
    if (!/^[\p{L}\p{M}\p{N} ._'-]{1,28}$/u.test(name))
      throw new BadRequestException();
    this.store.rename(uin, name);
    this.updates.next({});
    return { uin, name };
  }

  @Get('users')
  users(
    @Req() req: Request,
    @Query('q') q: unknown = '',
    @Query('online') online?: string,
  ) {
    if (typeof q !== 'string' || q.length > 60) throw new BadRequestException();
    return this.store.directory(
      this.me(req),
      q.trim().normalize('NFC'),
      online === '1',
    );
  }

  @Get('messages/:peer')
  history(
    @Req() req: Request,
    @Param('peer') raw: string,
    @Query('before') before?: string,
  ) {
    const me = this.me(req);
    return this.store.history(
      me,
      peerId(raw, me),
      before === undefined ? Number.MAX_SAFE_INTEGER : validId(Number(before)),
    );
  }

  @Post('messages/:peer')
  send(
    @Req() req: Request,
    @Param('peer') raw: string,
    @Body('text') value: unknown,
  ) {
    const me = this.me(req);
    const peer = peerId(raw, me);
    const text = typeof value === 'string' ? value.trim() : '';
    if (!text || text.length > 2000 || text.includes('\0'))
      throw new BadRequestException();
    const message = this.store.send(me, peer, text);
    this.updates.next({ target: me, peer, incoming: false });
    this.updates.next({ target: peer, peer: me, incoming: true });
    return message;
  }

  @Post('messages/:peer/read')
  read(
    @Req() req: Request,
    @Param('peer') raw: string,
    @Body('through') through: unknown,
  ) {
    const me = this.me(req);
    if (this.store.read(me, peerId(raw, me), validId(through)))
      this.updates.next({ target: me, read: true });
    return { ok: true };
  }

  @Sse('events')
  events(@Req() req: Request): Observable<MessageEvent> {
    const me = this.me(req);
    return new Observable((client) => {
      this.store.presence(me, true);
      const sub = this.updates.subscribe(({ target, ...data }) => {
        if (!target || target === me) client.next({ data });
      });
      this.updates.next({});
      const ping = setInterval(
        () => client.next({ type: 'ping', data: 'ok' }),
        20000,
      );
      return () => {
        clearInterval(ping);
        sub.unsubscribe();
        this.store.presence(me, false);
        this.updates.next({});
      };
    });
  }
}

@Module({ controllers: [LiveController], providers: [Store] })
class AppModule {}

export async function createApp() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bodyParser: false,
    logger: ['error', 'warn'],
  });
  if (process.env.TRUST_PROXY === '1') app.set('trust proxy', 'loopback');
  let minute = 0;
  const rates = new Map<string, number>();
  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    res.set('Cache-Control', 'no-store');
    if (req.method === 'POST') {
      if (req.get('X-Home-Page') !== '1' || !req.is('application/json'))
        return res.sendStatus(403);
      const now = Math.floor(Date.now() / 60000);
      if (minute !== now) {
        minute = now;
        rates.clear();
      }
      const registration = /^\/session\/?$/i.test(req.path);
      const key = req.ip + (registration ? '/session' : '/write');
      const count = (rates.get(key) || 0) + 1;
      rates.set(key, count);
      if (count > (registration ? 30 : 120)) return res.sendStatus(429);
    }
    next();
  });
  app.useBodyParser('json', { limit: '16kb' });
  app.useStaticAssets(resolve(__dirname, '../../dist'));
  return app;
}

if (require.main === module) {
  void createApp().then((app) =>
    app.listen(
      Number(process.env.PORT || 3100),
      process.env.HOST || '127.0.0.1',
    ),
  );
}
