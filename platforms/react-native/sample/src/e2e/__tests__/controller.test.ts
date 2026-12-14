import {E2EController, type E2ECommandTarget} from '../controller';
import type {BuyerIdentityMode} from '../../auth/types';

class E2ECommandTargetSpy implements E2ECommandTarget {
  calls: string[] = [];
  variantIdError: Error | null = null;
  addCartLineError: Error | null = null;
  onResetCart: (() => Promise<void>) | null = null;
  prepareCount = 0;
  onPrepare: (() => Promise<void>) | null = null;

  async prepare() {
    this.prepareCount += 1;
    await this.onPrepare?.();
  }

  async selectBuyerIdentityMode(mode: BuyerIdentityMode) {
    this.calls.push(`selectBuyerIdentityMode(${mode})`);
  }

  async resetCart() {
    this.calls.push('resetCart');
    await this.onResetCart?.();
  }

  async variantId(productIndex: number) {
    this.calls.push(`variantId(atProductIndex: ${productIndex})`);

    if (this.variantIdError) {
      throw this.variantIdError;
    }

    return `variant-${productIndex}`;
  }

  async addCartLine(variantId: string, quantity: number) {
    this.calls.push(`addCartLine(${variantId}, ${quantity})`);

    if (this.addCartLineError) {
      throw this.addCartLineError;
    }
  }

  async showCart() {
    this.calls.push('showCart');
  }

  async presentCheckout(url: string) {
    this.calls.push(`presentCheckout(${url})`);
  }

  async closeCheckout() {
    this.calls.push('closeCheckout');
  }

  async preloadCheckout(url: string) {
    this.calls.push(`preloadCheckout(${url})`);
  }

  async clearPreload() {
    this.calls.push('clearPreload');
  }

  async setPreloadingEnabled(enabled: boolean) {
    this.calls.push(`setPreloadingEnabled(${enabled})`);
  }

  async report(failure: string) {
    this.calls.push(`report(${failure})`);
  }
}

function controlLink(path: string) {
  return `com.shopify.checkoutkit.reactnativedemo://e2e${path}`;
}

function handle(path: string, target: E2ECommandTargetSpy) {
  return new E2EController(target).handle(controlLink(path));
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(value => {
    resolve = value;
  });

  return {promise, resolve};
}

describe('E2EController', () => {
  it('ignores links that are not control links', async () => {
    const target = new E2ECommandTargetSpy();

    const handled = await new E2EController(target).handle(
      'https://example.com/cart',
    );

    expect(handled).toBe(false);
    expect(target.calls).toEqual([]);
  });

  it('reports a parse failure', async () => {
    const target = new E2ECommandTargetSpy();

    const handled = await handle('/teleport', target);

    expect(handled).toBe(true);
    expect(target.calls).toEqual(['report(Unsupported e2e command)']);
  });

  it('resets the cart', async () => {
    const target = new E2ECommandTargetSpy();

    const handled = await handle('/reset', target);

    expect(handled).toBe(true);
    expect(target.calls).toEqual(['resetCart']);
  });

  it('seeds the cart from a variant id', async () => {
    const target = new E2ECommandTargetSpy();

    await handle(
      '/cart?variantId=gid://shopify/ProductVariant/1&quantity=3&buyerIdentityMode=hardcoded',
      target,
    );

    expect(target.calls).toEqual([
      'selectBuyerIdentityMode(hardcoded)',
      'resetCart',
      'addCartLine(gid://shopify/ProductVariant/1, 3)',
      'showCart',
    ]);
  });

  it('seeds the cart from a product index', async () => {
    const target = new E2ECommandTargetSpy();

    await handle('/cart?productIndex=2', target);

    expect(target.calls).toEqual([
      'resetCart',
      'variantId(atProductIndex: 2)',
      'addCartLine(variant-2, 1)',
      'showCart',
    ]);
  });

  it('selects the buyer identity mode before seeding because selecting it resets the cart', async () => {
    const target = new E2ECommandTargetSpy();

    await handle('/cart?productIndex=0&buyerIdentityMode=guest', target);

    expect(target.calls[0]).toBe('selectBuyerIdentityMode(guest)');
  });

  it('reports a seed failure and does not show the cart', async () => {
    const target = new E2ECommandTargetSpy();
    target.variantIdError = new Error('No product at index 9');

    await handle('/cart?productIndex=9', target);

    expect(target.calls).toEqual([
      'resetCart',
      'variantId(atProductIndex: 9)',
      'report(No product at index 9)',
    ]);
  });

  it('reports that sign in is not implemented', async () => {
    const target = new E2ECommandTargetSpy();

    await handle('/signIn', target);

    expect(target.calls).toEqual(['report(signIn is not implemented yet)']);
  });

  it('presents the stand-in checkout', async () => {
    const target = new E2ECommandTargetSpy();

    await handle('/standIn?scenario=start&port=9001', target);

    expect(target.calls).toEqual([
      'presentCheckout(https://localhost:9001/checkout?scenario=start)',
    ]);
  });

  it('closes the presented checkout from app code', async () => {
    const target = new E2ECommandTargetSpy();

    const handled = await handle('/close', target);

    expect(handled).toBe(true);
    expect(target.calls).toEqual(['closeCheckout']);
  });

  it('presents the stand-in checkout of a cart', async () => {
    const target = new E2ECommandTargetSpy();

    await handle('/standIn?cart=second', target);

    expect(target.calls).toEqual([
      'presentCheckout(https://localhost:8456/checkout?scenario=ready&cart=second)',
    ]);
  });

  it('preloads the url that the stand-in command presents', async () => {
    const target = new E2ECommandTargetSpy();

    await handle(
      '/preloadStandIn?scenario=ready&port=9001&cart=first&preloadStatus=404',
      target,
    );

    expect(target.calls).toEqual([
      'preloadCheckout(https://localhost:9001/checkout?scenario=ready&cart=first&preloadStatus=404)',
    ]);
  });

  it('clears the preload', async () => {
    const target = new E2ECommandTargetSpy();

    await handle('/clearPreload', target);

    expect(target.calls).toEqual(['clearPreload']);
  });

  it.each([
    ['false', false],
    ['true', true],
  ])('turns preloading %s', async (parameter, enabled) => {
    const target = new E2ECommandTargetSpy();

    await handle(`/preloading?enabled=${parameter}`, target);

    expect(target.calls).toEqual([`setPreloadingEnabled(${enabled})`]);
  });

  it('prepares once, and runs no command before preparation ends', async () => {
    const target = new E2ECommandTargetSpy();
    const controller = new E2EController(target);
    const releasePreparation = deferred();
    target.onPrepare = () => releasePreparation.promise;

    const first = controller.handle(controlLink('/clearPreload'));
    const second = controller.handle(controlLink('/clearPreload'));
    await new Promise(resolve => setImmediate(resolve));

    expect(target.prepareCount).toBe(1);
    expect(target.calls).toEqual([]);

    releasePreparation.resolve();
    await Promise.all([first, second]);

    expect(target.prepareCount).toBe(1);
    expect(target.calls).toEqual(['clearPreload', 'clearPreload']);
  });

  it('does not prepare for a link that is not a control link', async () => {
    const target = new E2ECommandTargetSpy();

    await new E2EController(target).handle('https://example.com/cart');

    expect(target.prepareCount).toBe(0);
  });

  it('reports a failed preparation and runs no command', async () => {
    const target = new E2ECommandTargetSpy();
    target.onPrepare = async () => {
      throw new Error('Diagnostics did not start');
    };

    await handle('/clearPreload', target);

    expect(target.calls).toEqual(['report(Diagnostics did not start)']);
  });

  it('serializes concurrent commands', async () => {
    const target = new E2ECommandTargetSpy();
    const controller = new E2EController(target);
    const firstResetStarted = deferred();
    const releaseFirstReset = deferred();
    let resetCount = 0;

    target.onResetCart = async () => {
      resetCount += 1;
      if (resetCount === 1) {
        firstResetStarted.resolve();
        await releaseFirstReset.promise;
      }
    };

    const first = controller.handle(controlLink('/reset'));
    await firstResetStarted.promise;
    const second = controller.handle(controlLink('/reset'));
    await Promise.resolve();

    expect(target.calls).toEqual(['resetCart']);

    releaseFirstReset.resolve();
    await Promise.all([first, second]);

    expect(target.calls).toEqual(['resetCart', 'resetCart']);
  });
});
