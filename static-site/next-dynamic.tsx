import { lazy, Suspense, type ComponentType, type ReactNode } from 'react';

// Stands in for `next/dynamic` in the static build, which has no server.
export default function dynamic<Props extends object>(
  load: () => Promise<{ default: ComponentType<Props> }>,
  options: { ssr?: boolean; loading?: () => ReactNode } = {},
) {
  const Component = lazy(load) as unknown as ComponentType<Props>;
  return function Dynamic(props: Props) {
    return (
      <Suspense fallback={options.loading?.() ?? null}>
        <Component {...props} />
      </Suspense>
    );
  };
}
