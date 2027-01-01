import Image from "next/image";
import logo from "@/public/assets/logo.png";

export function BrandLogo({ size = 32 }: { size?: number }) {
  return (
    <Image
      src={logo}
      alt=""
      width={size}
      height={size}
      priority
      className="shrink-0 select-none"
    />
  );
}
