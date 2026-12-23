import type { ComponentPropsWithoutRef } from 'react'
export type ButtonProps = Omit<ComponentPropsWithoutRef<'button'>, 'type'> & {
  variant?: 'normal' | 'primary' | 'selected'
}
export function Button({ variant = 'normal', className = '', ...props }: ButtonProps) {
  const tone = variant === 'selected' ? 'on' : variant === 'primary' ? 'primary' : ''
  return (
    <button type="button" {...props} className={['btn', tone, className].filter(Boolean).join(' ')} />
  )
}
export const Dot = () => <i className="dot" data-ui="U15" aria-label="새 소식" />

export function OutlinedButton({ className = '', ...props }: ButtonProps) {
  return <Button {...props} className={className + ' outlined-control'} />
}
