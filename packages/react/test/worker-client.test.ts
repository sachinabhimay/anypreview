import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkerClient } from '../src/worker-client';

type Req = { id: number; n: number };
type Res = { id: number; twice: number } | { id: number; error: string };

/** A stand-in Worker: records what it is sent; the test answers for it. */
class FakeWorker {
  static all: FakeWorker[] = [];
  onmessage?: (e: MessageEvent<Res>) => void;
  onerror?: (e: Partial<ErrorEvent>) => void;
  sent: Req[] = [];
  terminated = false;
  constructor() {
    FakeWorker.all.push(this);
  }
  postMessage(m: Req) {
    this.sent.push(m);
  }
  terminate() {
    this.terminated = true;
  }
  reply(data: Res) {
    this.onmessage?.({ data } as MessageEvent<Res>);
  }
}

const make = (onStopped?: () => void) => new WorkerClient<Req, Res>({ spawn: () => new Worker('x'), jobOf: (r) => r.id, onStopped });
const read = (r: Res) => {
  if ('error' in r) throw new Error(r.error);
  return r.twice;
};
const ask = (c: WorkerClient<Req, Res>, n: number, lost: () => number | Promise<number> = () => -1) => c.request((id) => ({ id, n }), read, lost);

beforeEach(() => {
  FakeWorker.all = [];
  vi.stubGlobal('Worker', FakeWorker);
});
afterEach(() => vi.unstubAllGlobals());

describe('worker client', () => {
  it('starts one worker for every job and gives each reply to its own job', async () => {
    const c = make();
    expect(c.start()).toBe(true);
    expect(c.start()).toBe(true);
    const a = ask(c, 1);
    const b = ask(c, 2);
    expect(FakeWorker.all).toHaveLength(1);
    const w = FakeWorker.all[0]!;
    w.reply({ id: w.sent[1]!.id, twice: 4 });
    w.reply({ id: w.sent[0]!.id, twice: 2 });
    expect(await Promise.all([a, b])).toEqual([2, 4]);
  });

  it("rejects with the worker's error, and ignores replies to jobs that are done or unknown", async () => {
    const c = make();
    c.start();
    const p = ask(c, 1);
    const w = FakeWorker.all[0]!;
    w.reply({ id: w.sent[0]!.id, error: 'bad file' });
    await expect(p).rejects.toThrow('bad file');
    w.reply({ id: w.sent[0]!.id, twice: 2 });
    w.reply({ id: 99, twice: 2 });
  });

  it('does every running job in place when the worker stops, and never starts it again', async () => {
    const stopped = vi.fn();
    const c = make(stopped);
    c.start();
    const jobs = [ask(c, 1, () => 10), ask(c, 2, () => Promise.resolve(20))];
    const failing = ask(c, 3, () => {
      throw new Error('gone');
    });
    const w = FakeWorker.all[0]!;
    w.onerror!({});
    expect(await Promise.all(jobs)).toEqual([10, 20]);
    await expect(failing).rejects.toThrow('gone');
    expect(w.terminated).toBe(true);
    expect(stopped).toHaveBeenCalledOnce();
    expect(c.usable).toBe(false);
    expect(c.start()).toBe(false);
    expect(FakeWorker.all).toHaveLength(1);
    c.post({ id: 1, n: 1 }); // nothing to send it to: no error
    expect(w.sent).toHaveLength(3);
  });

  it('works in place from then on when the worker cannot be made', () => {
    const c = make();
    expect(
      c.start(() => {
        throw new Error('blocked by the Content-Security-Policy');
      }),
    ).toBe(false);
    expect(c.start()).toBe(false);
    expect(FakeWorker.all).toHaveLength(0);
  });

  it("uses the app's own worker, and needs the environment to have workers", () => {
    const own = new FakeWorker();
    const c = make();
    expect(c.start(() => own as unknown as Worker)).toBe(true);
    c.post({ id: 5, n: 5 });
    expect(own.sent).toEqual([{ id: 5, n: 5 }]);
    vi.stubGlobal('Worker', undefined);
    expect(make().start()).toBe(false);
  });

  it('keeps a job with several replies until it is finished', () => {
    const c = make();
    c.start();
    const onReply = vi.fn();
    const id = c.add({ onReply, onLost: () => {} });
    const w = FakeWorker.all[0]!;
    w.reply({ id, twice: 1 });
    w.reply({ id, twice: 2 });
    expect(c.has(id)).toBe(true);
    expect(c.finish(id)).toBe(true);
    expect(c.finish(id)).toBe(false);
    w.reply({ id, twice: 3 });
    expect(onReply).toHaveBeenCalledTimes(2);
  });
});
