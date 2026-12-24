// The production icon, as GitHub shows the Raylane app, whatever this build's channel.
import appIconUrl from "../../../../assets/prod/raylane-prod-web-apple-touch-180.png";

export function RaylaneAppIcon(props: { readonly className?: string }) {
  return <img src={appIconUrl} alt="" className={props.className} />;
}
