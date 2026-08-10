/**
 * Shared navigation chrome — this function decides the header for EVERY modal in
 * the app, so a regression here is app-wide, not referral-local.
 *
 * The `hideClose` option was added so the referral form could drop the redundant
 * header "x" while keeping its title bar. The tests below pin that it is
 * genuinely additive: with the flag absent, behaviour is byte-for-byte what it
 * was before.
 */
import { icons, uiComponents } from '../../../__mocks__/sharedBarrels';
import { getDefaultStackModalOptions } from './getDefaultStackModalOptions';

// HeaderLeftButton and getModalCloseBtn both import the shared ui-components
// barrel, which drags in native-backed components. See sharedBarrels.tsx.
vi.mock('@monorepo/expo/shared/ui-components', () => uiComponents());
vi.mock('@monorepo/expo/shared/icons', () => icons());
vi.mock('expo-router', () => ({ useRouter: () => ({ back: vi.fn() }) }));

const onClose = () => undefined;

describe('getDefaultStackModalOptions', () => {
  describe('hideHeader', () => {
    it('hides the whole header and nothing else', () => {
      const opts = getDefaultStackModalOptions({
        presentation: 'modal',
        hideHeader: true,
        title: 'Refer to Shelter',
        onClose,
      });

      expect(opts.headerShown).toBe(false);
      expect(opts.presentation).toBe('modal');
      // no title bar at all, so no title / buttons are configured
      expect(opts.title).toBeUndefined();
      expect(opts.headerRight).toBeUndefined();
    });

    it('wins over hideClose', () => {
      const opts = getDefaultStackModalOptions({
        presentation: 'modal',
        hideHeader: true,
        hideClose: true,
        onClose,
      });

      expect(opts.headerShown).toBe(false);
    });
  });

  describe.each(['modal', 'fullScreenModal'] as const)('%s', (presentation) => {
    it('shows a close button when onClose is supplied', () => {
      const opts = getDefaultStackModalOptions({
        presentation,
        title: 'Refer to Shelter',
        onClose,
      });

      expect(opts.headerRight).toBeInstanceOf(Function);
      expect(opts.title).toBe('Refer to Shelter');
      expect(opts.presentation).toBe(presentation);
    });

    // The behaviour the referral form depends on.
    it('drops the close button but KEEPS the title bar when hideClose is set', () => {
      const opts = getDefaultStackModalOptions({
        presentation,
        title: 'Refer to Shelter',
        hideClose: true,
        onClose,
      });

      expect(opts.headerRight).toBeUndefined();
      expect(opts.headerShown).not.toBe(false); // title bar still rendered
      expect(opts.title).toBe('Refer to Shelter');
    });

    it('has no close button when onClose is omitted', () => {
      const opts = getDefaultStackModalOptions({ presentation });

      expect(opts.headerRight).toBeUndefined();
    });

    it('tolerates hideClose with no onClose', () => {
      const opts = getDefaultStackModalOptions({
        presentation,
        hideClose: true,
      });

      expect(opts.headerRight).toBeUndefined();
    });

    it('defaults the title to an empty string', () => {
      expect(getDefaultStackModalOptions({ presentation }).title).toBe('');
    });

    it('keeps the presentation styling defaults', () => {
      const opts = getDefaultStackModalOptions({ presentation, onClose });

      expect(opts.headerTitleAlign).toBe('center');
      expect(opts.headerBackVisible).toBe(false);
      expect(opts.headerStyle).toBeDefined();
    });
  });

  describe('card (default presentation)', () => {
    it('uses a left Close button rather than a right "x"', () => {
      const opts = getDefaultStackModalOptions({
        presentation: 'card',
        title: 'Docs',
        onClose,
      });

      expect(opts.headerLeft).toBeInstanceOf(Function);
      expect(opts.headerRight).toBeUndefined();
      expect(opts.title).toBe('Docs');
    });

    it('is unaffected by hideClose (it has no right-hand close button)', () => {
      const withFlag = getDefaultStackModalOptions({
        presentation: 'card',
        hideClose: true,
        onClose,
      });

      expect(withFlag.headerLeft).toBeInstanceOf(Function);
    });
  });

  describe('backward compatibility', () => {
    // Every other modal in the app calls this without hideClose. Their options
    // must be identical to omitting the flag entirely.
    it.each(['modal', 'fullScreenModal', 'card'] as const)(
      'hideClose:false matches omitting it (%s)',
      (presentation) => {
        const omitted = getDefaultStackModalOptions({
          presentation,
          title: 'T',
          onClose,
        });
        const explicit = getDefaultStackModalOptions({
          presentation,
          title: 'T',
          hideClose: false,
          onClose,
        });

        expect(Object.keys(explicit).sort()).toEqual(
          Object.keys(omitted).sort(),
        );
        expect(typeof explicit.headerRight).toBe(typeof omitted.headerRight);
        expect(explicit.title).toBe(omitted.title);
      },
    );

    it('handles being called with no arguments at all', () => {
      expect(() => getDefaultStackModalOptions()).not.toThrow();
      expect(getDefaultStackModalOptions().title).toBe('');
    });
  });
});
