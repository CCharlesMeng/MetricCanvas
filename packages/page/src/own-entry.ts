/** JSON 字典的键只来自输入自身，即使它们与 Object.prototype 的成员同名。 */
export function ownEntry<T>(
  entries: Partial<Record<'value', Readonly<Record<string, T>>>>['value'],
  key: string,
): T | undefined {
  return entries && Object.hasOwn(entries, key) ? entries[key] : undefined;
}

/** 结果行仍是普通对象。仅对会触发继承 setter 的键显式创建可枚举数据属性。 */
export function setOwnEntry<T>(entries: Record<string, T>, key: string, value: NoInfer<T>): void {
  if (key === '__proto__') {
    Object.defineProperty(entries, key, {
      value,
      writable: true,
      enumerable: true,
      configurable: true,
    });
    return;
  }
  entries[key] = value;
}
