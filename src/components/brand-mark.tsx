import Image from "next/image";

export function BrandMark() {
  return (
    <span className="inline-flex h-8 items-center gap-2 text-sm leading-none font-semibold tracking-tight">
      <Image src="/brand/anyfile-64.png" alt="" width={24} height={24}
        className="size-6 rounded-sm" unoptimized />
      <span>Anyfile</span>
    </span>
  );
}
