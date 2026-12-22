// One instance per resource per mounted dashboard. Never shared by server requests.
export class HomeResource<T> {
  private value: { data: T | null; error: string } = { data: null, error: "" };
  private listeners = new Set<() => void>();
  private freshUntil = 0;
  private pending?: AbortController;

  private readonly read: (signal: AbortSignal, previous: T | null) => Promise<T>;
  private readonly ttl: number;

  constructor(read: (signal: AbortSignal, previous: T | null) => Promise<T>, ttl = 60_000) {
    this.read = read;
    this.ttl = ttl;
  }

  snapshot = () => this.value;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  private cancel() {
    this.pending?.abort();
    this.pending = undefined;
  }

  clear() {
    this.cancel();
    this.freshUntil = 0;
    this.value = { data: null, error: "" };
    this.listeners.forEach((notify) => notify());
  }

  accept = (data: T) => {
    this.cancel();
    this.value = { data, error: "" };
    this.freshUntil = Date.now() + this.ttl;
    this.listeners.forEach((notify) => notify());
  };

  // A committed write supersedes even a request that started milliseconds ago.
  invalidate = () => {
    this.cancel();
    this.freshUntil = 0;
    this.ensure();
  };

  // A confirmed match changes Home even when Calendar is the mounted route.
  refreshCached() {
    this.cancel();
    this.freshUntil = 0;
    this.ensure(this.value.data !== null);
  }

  ensure = (includeCached = false) => {
    if ((!includeCached && !this.listeners.size) || this.pending || Date.now() < this.freshUntil) return;
    const controller = new AbortController();
    this.pending = controller;
    void this.read(controller.signal, this.value.data).then((data) => {
      if (this.pending === controller) this.accept(data);
    }).catch((cause) => {
      if (this.pending !== controller) return;
      this.pending = undefined;
      this.value = { data: this.value.data, error: cause instanceof Error ? cause.message : "Refresh unavailable" };
      this.listeners.forEach((notify) => notify());
    });
  };
}
