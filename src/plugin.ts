import streamDeck from "@elgato/streamdeck";

import { DeploymentStatus } from "./actions/deployment-status";

streamDeck.logger.setLevel("warn");

streamDeck.actions.registerAction(new DeploymentStatus());

streamDeck.connect();