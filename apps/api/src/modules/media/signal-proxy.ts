import type { IncomingMessage } from 'node:http';
import { connect, type Socket } from 'node:net';
import type { Duplex } from 'node:stream';
import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { refuse, UpgradeRouter } from '../../common/upgrade-router.ts';
import { API_CONFIG, type ApiConfig } from '../../config/config.ts';

// LiveKit signalizatsiyasi (WebSocket /rtc) hub'ning TLS'i orqali: bitta origin va sertifikat. Autentifikatsiya —
// so'rovdagi qisqa umrli token (LiveKit tekshiradi); bu yerda baytlar o'zgartirilmay uzatiladi. Media (DTLS-SRTP)
// bu yo'ldan o'tmaydi.
@Injectable()
export class SignalProxy implements OnModuleInit, OnModuleDestroy {
  readonly #sockets = new Set<Duplex | Socket>();
  #unroute: (() => void) | undefined;

  constructor(
    @Inject(API_CONFIG) private readonly config: ApiConfig,
    @Inject(UpgradeRouter) private readonly router: UpgradeRouter,
  ) {}

  onModuleInit(): void {
    if (!this.config.media) return;
    const target = new URL(this.config.media.url);
    this.#unroute = this.router.route(/^\/rtc(\/|$)/, (req, socket, head) => this.#pipe(target, req, socket, head));
  }

  onModuleDestroy(): void {
    this.#unroute?.();
    for (const socket of this.#sockets) socket.destroy();
  }

  #pipe(target: URL, req: IncomingMessage, socket: Duplex, head: Buffer): void {
    let connected = false;
    const upstream = connect(Number(target.port || 80), target.hostname, () => {
      connected = true;
      const headers: string[] = [];
      for (let i = 0; i < req.rawHeaders.length; i += 2) {
        const name = req.rawHeaders[i] as string;
        // Panel cookie'si media serverga bormaydi.
        if (name.toLowerCase() !== 'cookie') headers.push(`${name}: ${req.rawHeaders[i + 1]}`);
      }
      upstream.write(`${req.method} ${req.url} HTTP/1.1\r\n${headers.join('\r\n')}\r\n\r\n`);
      if (head.length) upstream.write(head);
      socket.pipe(upstream).pipe(socket);
    });
    for (const s of [socket, upstream]) this.#sockets.add(s);
    const close = () => {
      for (const s of [socket, upstream]) {
        this.#sockets.delete(s);
        s.destroy();
      }
    };
    upstream.on('error', () => {
      if (!connected) refuse(socket, 502, 'Bad Gateway');
      else close();
    });
    upstream.on('close', () => connected && close());
    socket.on('error', close);
    socket.on('close', close);
  }
}
