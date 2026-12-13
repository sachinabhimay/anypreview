/**
 * The page's side of a module worker: started on first use, shared by every job, and given up for
 * good when it cannot run (a Content-Security-Policy, the bundler's setup, server rendering), in
 * which case each running job is told so it can do its work on this thread. What is sent and
 * answered is each worker's own; a reply names its job by the id the job was given here.
 */
import { toError } from './util';

export interface WorkerJob<Res> {
  onReply: (reply: Res) => void;
  /** The worker stopped before the job was done: do the work here instead. */
  onLost: () => void;
}

export interface WorkerClientOptions<Res> {
  /** Start the bundled worker. Bundlers need `new Worker(new URL(…), …)` written out where it is used. */
  spawn: () => Worker;
  /** The job a reply belongs to. */
  jobOf: (reply: Res) => number;
  /** Forget what the worker was known to hold. */
  onStopped?: () => void;
}

export class WorkerClient<Req, Res> {
  private worker: Worker | undefined;
  private broken = false;
  private nextId = 1;
  private readonly jobs = new Map<number, WorkerJob<Res>>();

  constructor(private readonly options: WorkerClientOptions<Res>) {}

  /** Whether a worker may be used (it has not failed, and this environment has workers). */
  get usable(): boolean {
    return !this.broken && typeof Worker !== 'undefined';
  }

  /** Start the worker if it is not running, with the app's own `create` if given. False: work on this thread. */
  start(create?: () => Worker): boolean {
    if (!this.usable) return false;
    if (this.worker) return true;
    let worker: Worker;
    try {
      worker = create ? create() : this.options.spawn();
    } catch {
      this.broken = true;
      return false;
    }
    worker.onmessage = (e: MessageEvent<Res>) => this.jobs.get(this.options.jobOf(e.data))?.onReply(e.data);
    worker.onerror = (e) => {
      e.preventDefault?.();
      this.stop();
    };
    this.worker = worker;
    return true;
  }

  private stop(): void {
    this.broken = true;
    this.worker?.terminate();
    this.worker = undefined;
    this.options.onStopped?.();
    const lost = [...this.jobs.values()];
    this.jobs.clear();
    for (const job of lost) job.onLost();
  }

  /** Register a job; its replies come to it until `finish`. */
  add(job: WorkerJob<Res>): number {
    const id = this.nextId++;
    this.jobs.set(id, job);
    return id;
  }

  /** Take a job off the list. False when it was already done, cancelled or lost. */
  finish(id: number): boolean {
    return this.jobs.delete(id);
  }

  has(id: number): boolean {
    return this.jobs.has(id);
  }

  /** Send a message; does nothing once the worker has stopped. */
  post(message: Req): void {
    this.worker?.postMessage(message);
  }

  /** A job with one reply. `read` takes the result from it (or throws); `lost` is used if the worker stops. */
  request<T>(message: (id: number) => Req, read: (reply: Res) => T, lost: () => T | Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const settle = (get: () => T | Promise<T>) => {
        try {
          resolve(get());
        } catch (err) {
          reject(toError(err));
        }
      };
      const id = this.add({
        onReply: (reply) => {
          this.finish(id);
          settle(() => read(reply));
        },
        onLost: () => settle(lost),
      });
      this.post(message(id));
    });
  }
}
