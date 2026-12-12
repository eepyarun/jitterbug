import { ComparePage } from "@/components/CompareView";

export default function Page({ searchParams }: { searchParams: { a?: string; b?: string } }) {
  return <ComparePage a={searchParams.a ?? null} b={searchParams.b ?? null} />;
}
