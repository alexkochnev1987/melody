import type { ComponentProps } from 'react';

type ButtonProps = ComponentProps<'button'> & { variant?: 'primary' | 'secondary' };

export function Button({ type = 'button', variant = 'primary', ...props }: ButtonProps) {
  return <button {...props} type={type} data-variant={variant} />;
}

type FieldDensity = { density?: 'compact' };

export function Input({ density, ...props }: ComponentProps<'input'> & FieldDensity) {
  return <input {...props} data-density={density} />;
}

export function Select({ density, ...props }: ComponentProps<'select'> & FieldDensity) {
  return <select {...props} data-density={density} />;
}
