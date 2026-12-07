import { useEffect, useRef, useState } from 'react';

// Swipe-down ("pull") to refresh, like Messenger and other mobile apps.
// A pull only starts when every scrollable area under the finger is already
// scrolled to the top, so normal scrolling through the list is unaffected.
const THRESHOLD = 70;
const MAX_PULL = 110;

const scrolledDown = (target, root) => {
    for (let node = target; node && node !== document.documentElement; node = node.parentElement) {
        if (node.scrollTop > 0) return true;
        if (node === root) break;
    }
    const outer = root?.closest?.('.ggo-mobile-scroll');
    return Boolean((outer && outer.scrollTop > 0) || window.scrollY > 0);
};

export function usePullToRefresh(onRefresh, { disabled = false } = {}) {
    const ref = useRef(null);
    const [pull, setPull] = useState(0);
    const [refreshing, setRefreshing] = useState(false);
    const state = useRef({ startY: null, startX: 0, distance: 0 });
    const latest = useRef({ onRefresh, disabled, refreshing });
    latest.current = { onRefresh, disabled, refreshing };

    useEffect(() => {
        const element = ref.current;
        if (!element) return undefined;

        const reset = () => {
            state.current = { startY: null, startX: 0, distance: 0 };
            setPull(0);
        };

        const onStart = event => {
            const { disabled: off, refreshing: busy } = latest.current;
            if (off || busy || event.touches.length !== 1 || scrolledDown(event.target, element)) return;
            state.current = { startY: event.touches[0].clientY, startX: event.touches[0].clientX, distance: 0 };
        };

        const onMove = event => {
            const { startY, startX } = state.current;
            if (startY === null) return;
            const dy = event.touches[0].clientY - startY;
            const dx = Math.abs(event.touches[0].clientX - startX);
            // Upward or mostly sideways gestures are normal scrolling/swiping.
            if (dy <= 0 || dx > dy) {
                if (state.current.distance) setPull(0);
                state.current.distance = 0;
                return;
            }
            const distance = Math.min(MAX_PULL, dy * 0.5);
            state.current.distance = distance;
            setPull(distance);
            if (event.cancelable) event.preventDefault();
        };

        const onEnd = async () => {
            const { distance, startY } = state.current;
            if (startY === null) return;
            reset();
            if (distance < THRESHOLD || latest.current.refreshing) return;
            setRefreshing(true);
            try {
                await latest.current.onRefresh?.();
            } finally {
                setRefreshing(false);
            }
        };

        element.addEventListener('touchstart', onStart, { passive: true });
        element.addEventListener('touchmove', onMove, { passive: false });
        element.addEventListener('touchend', onEnd);
        element.addEventListener('touchcancel', reset);
        return () => {
            element.removeEventListener('touchstart', onStart);
            element.removeEventListener('touchmove', onMove);
            element.removeEventListener('touchend', onEnd);
            element.removeEventListener('touchcancel', reset);
        };
    }, []);

    return { ref, pull, refreshing, ready: pull >= THRESHOLD };
}
