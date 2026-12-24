import { Card } from '../../components/ui/Card';

/** Render inside a <dl>. */
export function StatTile({ label, value }: { label: string; value: string }) {
  return (
    <Card>
      <dt className="text-muted">{label}</dt>
      <dd className="mt-1 text-4xl font-black">{value}</dd>
    </Card>
  );
}
