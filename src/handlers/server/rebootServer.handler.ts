import i18next from "i18next";
import { di } from "@/config/DIContainer";
import { RebootServerType } from "@/schemas";
import { ServerService } from "@/services/server";
import { AppFastifyHandler } from "@/types/shared";

export const rebootServerHandler: AppFastifyHandler<RebootServerType> = async (
  req,
  reply,
) => {
  const i18n = req.i18n || i18next;
  const serverService = di.container.resolve<ServerService>(ServerService.key);

  await serverService.rebootServer();

  reply.code(200).send({ message: i18n.t("services.server.REBOOTING") });
};
