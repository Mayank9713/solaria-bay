import './ui/styles.css';
import { GameEngine } from './game/GameEngine';

const canvasRoot = document.getElementById('canvas-root');
const uiRoot = document.getElementById('ui-root');

if (canvasRoot && uiRoot) {
  new GameEngine(canvasRoot, uiRoot);
}
