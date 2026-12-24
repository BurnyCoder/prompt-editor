// One block of the editor: its text box, the labels it uses, and buttons to move or delete it.
//
// Global context: app.js shows one of these per block and handles the events it emits. Labels are
// changed in the label bar at the bottom of the page, so this only displays them.

import { blockText, isIncluded } from "./prompt-model.js";

export const BlockEditor = {
  props: {
    block: Object,
    number: Number,
    ticked: Array, // ids of the ticked variants
    looks: Object, // label id -> { name, hue }
    active: Boolean, // the label bar currently belongs to this block
    repeat: Boolean, // left out because the same text appeared before
    selection: Array, // [start, end] of the text the label bar will change, if part of this block is selected
  },
  emits: ["edit", "action", "label", "drag"],
  computed: {
    text() {
      return blockText(this.block);
    },
    included() {
      return !this.repeat && this.block.pieces.some((piece) => isIncluded(piece, this.ticked));
    },
    usedLabels() {
      return [...new Set(this.block.pieces.flatMap((piece) => piece.labels))];
    },
  },
  methods: {
    /** Colour a piece by its labels, with one horizontal band per label. Universal text stays plain. */
    pieceStyle({ labels }) {
      const hues = labels.map((label) => this.looks[label]?.hue).filter((hue) => hue !== undefined);
      const size = 100 / hues.length;
      const bands = hues.map((hue, index) => `oklch(var(--highlight) ${hue}) ${index * size}% ${(index + 1) * size}%`);
      return bands.length > 0 ? { backgroundImage: `linear-gradient(${bands.join(", ")})` } : {};
    },
    dimmed(piece) {
      return this.repeat || !isIncluded(piece, this.ticked);
    },
  },
  // The text box itself is see-through. The layer behind it draws the same text with colours, and also
  // gives the box its height. A third layer shows the selection, also after the focus moved to the label
  // bar, where browsers would hide it. The layers must stay on one line here, or their spaces would shift the text.
  template: `
    <article class="block" :class="{ active, excluded: !included }">
      <div class="block-tools">
        <span class="drag-handle" draggable="true" title="Drag to move" aria-hidden="true"
          @dragstart="$emit('drag', $event)">⠿</span>
        <button type="button" title="Move up" :aria-label="'Move block ' + number + ' up'" @click="$emit('action', 'up')">↑</button>
        <button type="button" title="Move down" :aria-label="'Move block ' + number + ' down'" @click="$emit('action', 'down')">↓</button>
        <button type="button" title="Add a block below" :aria-label="'Add a block below block ' + number" @click="$emit('action', 'add')">+</button>
        <button type="button" title="Duplicate" :aria-label="'Duplicate block ' + number" @click="$emit('action', 'duplicate')">⧉</button>
        <button type="button" title="Delete" :aria-label="'Delete block ' + number" @click="$emit('action', 'delete')">✕</button>
      </div>
      <div class="layers">
        <div class="coloured-text" aria-hidden="true"><span v-for="piece in block.pieces" :class="{ dimmed: dimmed(piece) }" :style="pieceStyle(piece)">{{ piece.text }}</span>&#8203;</div>
        <textarea :value="text" :data-block-key="block.key" :aria-label="'Text of block ' + number" spellcheck="false"
          placeholder="Write or paste text. Select any part of it to label it."
          @input="$emit('edit', $event.target.value, $event.target.selectionStart)"></textarea>
        <div v-if="selection" class="kept-selection" aria-hidden="true">{{ text.slice(0, selection[0]) }}<mark>{{ text.slice(...selection) }}</mark></div>
      </div>
      <button type="button" class="block-labels" title="Change the labels of this block" @click="$emit('label')">
        <span v-for="label in usedLabels" class="chip" :class="{ universal: label === 'universal' }" :style="{ '--hue': looks[label]?.hue }">{{ looks[label]?.name }}</span>
        <span v-if="repeat" class="note">Repeat: this text already appears above, so it is left out.</span>
      </button>
    </article>`,
};
