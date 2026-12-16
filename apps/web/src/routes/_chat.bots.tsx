import { createFileRoute } from "@tanstack/react-router";
import { BotPage } from "~/components/bot/BotPage";
import { botSearchFromUrl } from "~/components/bot/state";

export const Route = createFileRoute("/_chat/bots")({
  validateSearch: botSearchFromUrl,
  component: BotPage,
});
