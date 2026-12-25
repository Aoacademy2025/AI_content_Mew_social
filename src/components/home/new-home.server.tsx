import "server-only";
import { homeData } from "./home-data.server";
import { HomeDoor } from "./home-door";

/** The new home page with today's prices, seats and counted facts. The same on `/` and on `/preview/home`. */
export async function NewHome() {
  return <HomeDoor {...await homeData()} />;
}
