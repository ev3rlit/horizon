/** What the field tests take from the engine, in one place. */
export * from '../../src/features/field'
export const toFieldList = <T>(record: Readonly<Record<string, T>>): readonly string[] =>
  Object.keys(record)
