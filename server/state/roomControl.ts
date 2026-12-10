import type { GameState, Player } from "./gameState.js";
import { guideOfSocket } from "./guideSeat.js";

/**
 * 房间控制权（D3）：房主，或房主离线时的在场真人，或讲解员。
 * 讲解员不下场，但拥有房主的控场权限（暂停、踢人、换 AI、开局、再来一局）。
 */
export interface RoomController {
  id: string;
  name: string;
  isGuide: boolean;
  isHost: boolean;
  connected: boolean;
}

/** 房主级控场（开局、改设置、踢人、再来一局）：房主 / 房主离线时的在场真人 / 讲解员 */
export function canControlRoom(actor: RoomController): boolean {
  return actor.isGuide || actor.isHost;
}

export function controllerOfPlayer(
  game: GameState,
  player: Player
): RoomController | null {
  if (player.isAI) return null;
  const owner = game.players.find((p) => p.id === game.roomOwnerId);
  const isHost = game.roomOwnerId === player.id || !owner || !owner.connected;
  return {
    id: player.id,
    name: player.name,
    isGuide: false,
    isHost,
    connected: player.connected !== false,
  };
}

export function controllerOfSocket(
  game: GameState,
  socketId: string
): RoomController | null {
  const player = game.players.find((p) => p.socketId === socketId && !p.isAI);
  if (player) return controllerOfPlayer(game, player);
  const guide = guideOfSocket(game, socketId);
  if (guide) {
    return {
      id: guide.id,
      name: guide.name,
      isGuide: true,
      isHost: false,
      connected: true,
    };
  }
  return null;
}

/** 暂停/恢复：房主、房主离线时的在场真人、讲解员 */
export function canControlPause(game: GameState, actor: { id: string; isAI?: boolean }): boolean {
  if (actor.isAI) return false;
  if (game.guide && game.guide.id === actor.id) {
    return game.guide.connected;
  }
  const owner = game.players.find((p) => p.id === game.roomOwnerId);
  return !owner || owner.id === actor.id || !owner.connected;
}
