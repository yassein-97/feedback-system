import type { ComponentProps, ReactNode } from 'react'

export function ReviewCheckbox({ children, ...input }: Omit<ComponentProps<'input'>, 'children' | 'type' | 'className'> & {
  children: ReactNode
}) {
  return <label className="request-change flex w-fit cursor-pointer items-center gap-1.5 py-1 text-primary">
    <input {...input} type="checkbox" className="m-0 size-4 min-h-0 accent-primary" />
    {children}
  </label>
}
