import { useRef, type RefObject } from 'react';

/** A ref holding this render's value, for callbacks and effects that outlive the render that made them. */
export function useLatest<T>(value: T): RefObject<T> {
  const ref = useRef(value);
  ref.current = value;
  return ref;
}
