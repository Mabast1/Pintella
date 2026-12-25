// Stands in for Cloudflare's own `cloudflare:workers` module when a worker runs in Node.
export class WorkerEntrypoint {
  constructor(ctx, env) {
    this.ctx = ctx
    this.env = env
  }
}
