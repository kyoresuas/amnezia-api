import i18next from "i18next";
import { di } from "@/config/DIContainer";
import { DeleteClientType } from "@/schemas";
import { ClientsService } from "@/services/clients";
import { Protocol, AppFastifyHandler } from "@/types/shared";

export const deleteClientHandler: AppFastifyHandler<DeleteClientType> = async (
  req,
  reply,
) => {
  const { clientId, protocol = Protocol.AMNEZIAWG } = req.body;
  const i18n = req.i18n || i18next;

  const clientsService = di.container.resolve<ClientsService>(
    ClientsService.key,
  );

  await clientsService.deleteClient({ clientId, protocol });

  reply.code(200).send({ message: i18n.t("swagger.messages.DELETED") });
};
