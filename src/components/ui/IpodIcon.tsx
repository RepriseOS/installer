import black from "../../assets/iPod11-Black.png";
import silver from "../../assets/iPod11-Silver.png";
import charcoal from "../../assets/iPod11B-Black.png";
import { classicFinish } from "../../lib/ipodArtwork";

const artwork = { silver, black, charcoal };

export function IpodIcon({ model, size = 48 }: { model?: string | null; size?: number }) {
  const finish = classicFinish(model);
  return (
    <img
      src={artwork[finish ?? "silver"]}
      width={size}
      height={size}
      alt=""
      draggable={false}
      className="shrink-0 select-none"
    />
  );
}
