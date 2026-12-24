import type { ComponentProps } from 'react';
import { Link } from 'react-router';
import { buttonStyles, type ButtonSize, type ButtonVariant } from './buttonStyles';

interface Appearance {
  variant?: ButtonVariant;
  size?: ButtonSize;
}

export function Button({
  variant,
  size,
  className = '',
  type = 'button',
  ...props
}: ComponentProps<'button'> & Appearance) {
  return <button type={type} className={`${buttonStyles(variant, size)} ${className}`} {...props} />;
}

export function ButtonLink({
  variant,
  size,
  className = '',
  ...props
}: ComponentProps<typeof Link> & Appearance) {
  return <Link className={`${buttonStyles(variant, size)} ${className}`} {...props} />;
}
