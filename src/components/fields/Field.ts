export interface FieldResult<T> {
  retained: T;
  matches: boolean;
}

export abstract class Field<T> {
  public async fill(value: T): Promise<FieldResult<T>> {
    await this.write(value);
    return this.verify(value);
  }

  public async verify(value: T): Promise<FieldResult<T>> {
    const retained = await this.read();
    return { retained, matches: this.matches(retained, value) };
  }

  protected matches(retained: T, expected: T) {
    return retained === expected;
  }

  protected abstract write(value: T): Promise<void>;
  protected abstract read(): Promise<T>;
}
