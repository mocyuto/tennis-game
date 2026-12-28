import type { MatchEvent, MatchState, Phase, Player, PlayerInput } from './match';
import { other } from './score';

// コートを180度回した座標
const turn = <T extends { x: number; z: number }>(at: T): T => ({ ...at, x: -at.x, z: -at.z });

const turnPlayer = (player: Player): Player => ({
  ...player,
  position: turn(player.position),
  velocity: turn(player.velocity),
});

const turnPhase = (phase: Phase): Phase =>
  phase.name === 'over' ? { ...phase, winner: other(phase.winner) } : phase;

function turnEvent(event: MatchEvent): MatchEvent {
  switch (event.kind) {
    case 'hit': {
      const { player, position, velocity, spin } = event.hit;
      const turned = { position: turn(position), velocity: turn(velocity), spin: turn(spin) };
      return { ...event, hit: { ...event.hit, player: other(player), ...turned } };
    }
    case 'bounce':
      return { ...event, position: turn(event.position) };
    case 'point':
      return { ...event, winner: other(event.winner) };
    default:
      return event;
  }
}

export const mirrorInput = (input: PlayerInput): PlayerInput => ({
  ...input,
  move: turn(input.move),
  aim: turn(input.aim),
});

// 相手から見た試合。どちらの選手から見ても、自分が0で手前
export function mirror(state: MatchState): MatchState {
  const { players, ball, phase, score, server, events } = state;
  return {
    ...state,
    players: [turnPlayer(players[1]), turnPlayer(players[0])],
    ball: ball && {
      ...ball,
      position: turn(ball.position),
      velocity: turn(ball.velocity),
      spin: turn(ball.spin),
      hitter: other(ball.hitter),
    },
    phase: turnPhase(phase),
    score: {
      ...score,
      points: [score.points[1], score.points[0]],
      games: [score.games[1], score.games[0]],
    },
    server: other(server),
    events: events.map(turnEvent),
  };
}
