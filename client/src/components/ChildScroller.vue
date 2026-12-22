<template>
  <!-- Scrolls the child cards and keeps off-screen ones discoverable. Cards are
       found by their data-child-id attribute, so the chips follow card order. -->
  <div class="d-flex flex-column">
    <div v-if="cards.length > 1" class="d-flex flex-wrap ga-1 px-3 pb-1 flex-shrink-0">
      <v-chip
        v-for="card in cards"
        :key="card.id"
        size="small"
        color="primary"
        :variant="card.visible ? 'flat' : 'outlined'"
        :title="`Show ${card.name}`"
        @click="scrollToCard(card.id)"
      >
        <strong v-if="card.letter" class="mr-1">{{ card.letter }}</strong>
        {{ card.name }}
      </v-chip>
    </div>

    <div class="frame flex-grow-1">
      <div
        ref="scroller"
        class="scroller h-100 overflow-y-auto"
        :style="{ '--fade-top': `${fadeTop}px`, '--fade-bottom': `${fadeBottom}px` }"
        @scroll.passive="measure"
      >
        <div ref="content">
          <slot></slot>
        </div>
      </div>

      <v-btn
        v-if="hasMoreBelow"
        class="more text-none"
        size="small"
        color="primary"
        rounded="pill"
        prepend-icon="mdi-chevron-double-down"
        @click="scrollDown"
      >
        {{ hiddenBelow ? `${hiddenBelow} more ${$plural(hiddenBelow, "child", "children")} below` : "More below" }}
      </v-btn>
    </div>
  </div>
</template>

<script>
// A card showing less than this many pixels counts as out of view.
const PEEK = 80;
// Height of the soft edge where cards continue out of view.
const FADE = 96;

export default {
  name: "ChildScroller",
  data() {
    return { cards: [], hiddenBelow: 0, hasMoreBelow: false, fadeTop: 0, fadeBottom: 0 };
  },
  mounted() {
    this.resizeObserver = new ResizeObserver(this.measure);
    this.resizeObserver.observe(this.$refs.scroller);
    this.resizeObserver.observe(this.$refs.content);
    // Catches edits that change a name or letter without changing the height.
    this.mutationObserver = new MutationObserver(this.measure);
    this.mutationObserver.observe(this.$refs.content, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["data-child-id", "data-child-name", "data-child-letter"],
    });
    this.measure();
  },
  beforeUnmount() {
    this.resizeObserver.disconnect();
    this.mutationObserver.disconnect();
  },
  methods: {
    cardElements() {
      return [...this.$refs.content.querySelectorAll("[data-child-id]")];
    },
    measure() {
      const scroller = this.$refs.scroller;
      if (!scroller) return;
      const view = scroller.getBoundingClientRect();
      let hiddenBelow = 0;
      this.cards = this.cardElements().map((el) => {
        const box = el.getBoundingClientRect();
        const shown = Math.min(box.bottom, view.bottom) - Math.max(box.top, view.top);
        const visible = shown >= Math.min(PEEK, box.height);
        if (!visible && box.top > view.top) hiddenBelow++;
        const { childId: id, childName: name, childLetter: letter } = el.dataset;
        return { id, name, letter, visible };
      });
      this.hiddenBelow = hiddenBelow;
      const below = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
      this.hasMoreBelow = below > 24;
      // Each fade grows with the distance scrollable that way, so it never
      // dims the first or last card at the end of the list.
      this.fadeTop = Math.min(FADE, Math.max(0, scroller.scrollTop));
      this.fadeBottom = Math.min(FADE, Math.max(0, below));
    },
    scrollToCard(id) {
      const scroller = this.$refs.scroller;
      const el = this.cardElements().find((card) => card.dataset.childId === id);
      if (!el) return;
      // Not scrollIntoView, which would also scroll the whole page.
      scroller.scrollBy({
        top: el.getBoundingClientRect().top - scroller.getBoundingClientRect().top,
        behavior: "smooth",
      });
    },
    scrollDown() {
      const scroller = this.$refs.scroller;
      scroller.scrollBy({ top: scroller.clientHeight * 0.8, behavior: "smooth" });
    },
  },
};
</script>

<style scoped>
.frame {
  position: relative;
  min-height: 0;
}

/* Fades the cards themselves to near transparency, so what is coming still shows. */
.scroller {
  mask-image: linear-gradient(
    to bottom,
    rgb(0 0 0 / 0.1),
    #000 var(--fade-top),
    #000 calc(100% - var(--fade-bottom)),
    rgb(0 0 0 / 0.1)
  );
}

.more {
  position: absolute;
  bottom: 8px;
  left: 50%;
  transform: translateX(-50%);
}
</style>
