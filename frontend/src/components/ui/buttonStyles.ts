export type ButtonVariant = 'primary' | 'accent' | 'secondary' | 'danger';
export type ButtonSize = 'md' | 'lg';

const VARIANTS: Record<ButtonVariant, string> = {
  primary: 'bg-electric text-white shadow-[0_4px_0_#4c1d95] hover:bg-[#6d28d9]',
  accent: 'bg-sun text-navy shadow-[0_4px_0_#b38f00] hover:bg-[#ffe14d]',
  secondary: 'bg-raised text-white shadow-[0_4px_0_#141a4a] hover:bg-line',
  danger: 'bg-answer-a text-white shadow-[0_4px_0_#7f1231] hover:bg-[#a8183d]',
};

const SIZES: Record<ButtonSize, string> = {
  md: 'min-h-11 px-5 text-base',
  lg: 'min-h-14 px-8 text-xl',
};

export function buttonStyles(variant: ButtonVariant = 'primary', size: ButtonSize = 'md') {
  return `inline-flex items-center justify-center gap-2 rounded-2xl font-extrabold transition
    active:translate-y-1 active:shadow-none disabled:pointer-events-none disabled:opacity-50
    ${VARIANTS[variant]} ${SIZES[size]}`;
}
