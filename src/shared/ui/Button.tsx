import type { ComponentPropsWithRef } from 'react'

const variants = {
  default: '',
  primary: ' button-primary',
  danger: ' button-danger',
  destructive: ' button-destructive',
}

type ButtonProps = ComponentPropsWithRef<'button'> & {
  variant?: keyof typeof variants
  compact?: boolean
}

export function Button({ variant = 'default', compact, className, type = 'button', ...props }: ButtonProps) {
  const classes = ['button' + variants[variant], compact && 'button-small', className].filter(Boolean).join(' ')
  return <button {...props} type={type} className={classes} />
}
