import { RunDetail } from "@/components/RunDetail";

export default function RunPage({ params }: { params: { id: string } }) {
  return <RunDetail id={decodeURIComponent(params.id)} />;
}
