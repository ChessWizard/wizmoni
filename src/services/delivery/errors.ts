export class DeliveryError extends Error {
  constructor(
    readonly key: string,
    readonly detail: string | null = null,
  ) {
    super(key);
    this.name = 'DeliveryError';
  }
}
