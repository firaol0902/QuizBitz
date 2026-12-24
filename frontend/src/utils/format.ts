const dateTime = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short' });
const number = new Intl.NumberFormat('en');
const percent = new Intl.NumberFormat('en', { style: 'percent', maximumFractionDigits: 1 });

export const formatDateTime = (iso: string) => dateTime.format(new Date(iso));
export const formatNumber = (value: number) => number.format(value);
export const formatPercent = (value: number) => percent.format(value);
/** 123456 -> "123 456", easier to read across a room. */
export const formatGameCode = (code: string) => `${code.slice(0, 3)} ${code.slice(3)}`;
