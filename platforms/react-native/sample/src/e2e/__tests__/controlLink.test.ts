import {
  parseControlLink,
  standInURL,
  type E2EStandInCommand,
  type E2EStandInPage,
} from '../controlLink';
import {BuyerIdentityMode} from '../../auth/types';

const REJECTED_NUMBERS = [
  '',
  '1.5',
  'abc',
  '1e3',
  '0x10',
  '0b11',
  '0o17',
  '2147483648',
  '99999999999999999999',
];

function parse(path: string) {
  return parseControlLink(`com.shopify.checkoutkit.reactnativedemo://e2e${path}`);
}

function expectRejection(path: string, message: string) {
  expect(() => parse(path)).toThrow(message);
}

describe('parseControlLink', () => {
  it('returns null when the link is not a control link', () => {
    expect(parseControlLink('https://example.com/cart')).toBeNull();
    expect(
      parseControlLink('com.shopify.checkoutkit.reactnativedemo://products/1'),
    ).toBeNull();
    expect(parseControlLink('not a url')).toBeNull();
  });

  it('parses every app scheme', () => {
    const expected = {command: 'cart', productIndex: 0, quantity: 1};
    const schemes = [
      'com.shopify.checkoutkit.reactnativedemo',
      'com.shopify.checkoutkit.swiftdemo',
      'com.shopify.checkoutkit.androiddemo',
    ];

    schemes.forEach((scheme) => {
      expect(parseControlLink(`${scheme}://e2e/cart?productIndex=0`)).toEqual(
        expected,
      );
    });
  });

  it('parses a scheme the matrix does not declare', () => {
    expect(
      parseControlLink('com.example.anything://e2e/cart?productIndex=0'),
    ).toEqual({command: 'cart', productIndex: 0, quantity: 1});
  });

  it('parses the reset command', () => {
    expect(parse('/reset')).toEqual({command: 'reset'});
  });

  it('parses the close command', () => {
    expect(parse('/close')).toEqual({command: 'close'});
    expect(parse('/close/')).toEqual({command: 'close'});
  });

  it.each([
    ['/reset?productIndex=0', 'Unknown reset parameters: productIndex'],
    ['/cart?productIndex=0&quantitiy=5', 'Unknown cart parameters: quantitiy'],
    ['/cart?productIndx=0', 'Unknown cart parameters: productIndx'],
    ['/cart?productIndex=0&foo=1&bar=2', 'Unknown cart parameters: bar, foo'],
    ['/signIn?emial=shopper@example.com', 'Unknown signIn parameters: emial'],
    ['/standIn?host=example.com', 'Unknown standIn parameters: host'],
    ['/close?scenario=ready', 'Unknown close parameters: scenario'],
  ])('rejects unknown parameters in %s', (path, message) => {
    expectRejection(path, message);
  });

  it.each(['', '/', '/teleport?productIndex=0', '/cart/extra?productIndex=0'])(
    'rejects the unknown command %s',
    path => {
      expectRejection(path, 'Unsupported e2e command');
    },
  );

  it.each(['/cart', '/cart?', '/cart?quantity=2'])(
    'rejects the cart command %s without a product selector',
    path => {
      expectRejection(path, 'Missing variantId or productIndex');
    },
  );

  it('rejects cart commands with both product selectors', () => {
    expectRejection(
      '/cart?variantId=gid://shopify/ProductVariant/1&productIndex=0',
      'Use variantId or productIndex, not both',
    );
  });

  it.each(['/cart?variantId=', '/cart?variantId=%20', '/cart?variantId=%0A'])(
    'rejects the blank variantId in %s',
    path => {
      expectRejection(path, 'variantId must not be blank');
    },
  );

  it.each([...REJECTED_NUMBERS, '0', '-1'])(
    'rejects the invalid quantity %s',
    quantity => {
      expectRejection(
        `/cart?productIndex=0&quantity=${quantity}`,
        'quantity must be a positive integer',
      );
    },
  );

  it.each([...REJECTED_NUMBERS, '-1'])(
    'rejects the invalid productIndex %s',
    productIndex => {
      expectRejection(
        `/cart?productIndex=${productIndex}`,
        'productIndex must be a non-negative integer',
      );
    },
  );

  it.each(['', 'member'])(
    'rejects the invalid buyerIdentityMode %s',
    buyerIdentityMode => {
      expectRejection(
        `/cart?productIndex=0&buyerIdentityMode=${buyerIdentityMode}`,
        'buyerIdentityMode must be guest, hardcoded, or customerAccount',
      );
    },
  );

  it('parses a cart command with a variant id', () => {
    expect(
      parse(
        '/cart?variantId=gid://shopify/ProductVariant/1&quantity=2&buyerIdentityMode=guest',
      ),
    ).toEqual({
      command: 'cart',
      variantId: 'gid://shopify/ProductVariant/1',
      quantity: 2,
      buyerIdentityMode: BuyerIdentityMode.Guest,
    });
  });

  it('parses a cart command with a product index and the default quantity', () => {
    expect(parse('/cart?productIndex=3&buyerIdentityMode=hardcoded')).toEqual({
      command: 'cart',
      productIndex: 3,
      quantity: 1,
      buyerIdentityMode: BuyerIdentityMode.Hardcoded,
    });
  });

  it('parses a cart command with a trailing slash', () => {
    expect(parse('/cart/?productIndex=3')).toEqual({
      command: 'cart',
      productIndex: 3,
      quantity: 1,
    });
  });

  it('parses a sign in command without an email', () => {
    expect(parse('/signIn')).toEqual({command: 'signIn'});
  });

  it('parses a sign in command with an email', () => {
    expect(parse('/signIn?email=shopper%2Be2e@example.com')).toEqual({
      command: 'signIn',
      email: 'shopper+e2e@example.com',
    });
  });

  it('decodes a literal plus in a query value as a space', () => {
    expect(parse('/signIn?email=shopper+e2e@example.com')).toEqual({
      command: 'signIn',
      email: 'shopper e2e@example.com',
    });
  });

  it.each(['/signIn?email=', '/signIn?email=%20', '/signIn?email=%0A'])(
    'rejects the blank sign in email in %s',
    path => {
      expectRejection(path, 'email must not be blank');
    },
  );

  it('parses a stand-in command with its defaults', () => {
    const link = parse('/standIn');

    expect(link).toEqual({command: 'standIn', scenario: 'ready', port: 8456});
    expect(standInURL(link as E2EStandInCommand)).toBe(
      'https://localhost:8456/checkout?scenario=ready',
    );
  });

  it('parses a stand-in command into a loopback url', () => {
    const link = parse('/standIn?scenario=start,complete&port=9001');

    expect(standInURL(link as E2EStandInCommand)).toBe(
      'https://localhost:9001/checkout?scenario=start,complete',
    );
  });

  it.each([
    '/standIn?scenario=',
    '/standIn?scenario=start%26host%3Dexample.com',
    '/standIn?scenario=%2F%2Fexample.com',
  ])('rejects the stand-in scenario in %s', path => {
    expectRejection(
      path,
      'scenario must be comma separated letters, digits, - or _',
    );
  });

  it.each(['', '80', '1023', '65536', '-1', '8456x'])(
    'rejects the stand-in port %p',
    port => {
      expectRejection(
        `/standIn?port=${port}`,
        'port must be an integer from 1024 to 65535',
      );
    },
  );

  it('parses the cart and preload status of a stand-in command', () => {
    const link = parse('/standIn?cart=second&preloadStatus=404');

    expect(link).toEqual({
      command: 'standIn',
      scenario: 'ready',
      port: 8456,
      cart: 'second',
      preloadStatus: 404,
    });
    expect(standInURL(link as E2EStandInPage)).toBe(
      'https://localhost:8456/checkout?scenario=ready&cart=second&preloadStatus=404',
    );
  });

  it('parses a preload stand-in command with its defaults', () => {
    expect(parse('/preloadStandIn')).toEqual({
      command: 'preloadStandIn',
      scenario: 'ready',
      port: 8456,
    });
  });

  it('parses a preload stand-in command with every parameter', () => {
    expect(
      parse(
        '/preloadStandIn?scenario=ready&port=9001&cart=first&preloadStatus=599',
      ),
    ).toEqual({
      command: 'preloadStandIn',
      scenario: 'ready',
      port: 9001,
      cart: 'first',
      preloadStatus: 599,
    });
  });

  it('rejects unknown preload stand-in parameters', () => {
    expectRejection(
      '/preloadStandIn?scenario=ready&host=example.com',
      'Unknown preloadStandIn parameters: host',
    );
  });

  it.each(['standIn', 'preloadStandIn'])(
    'rejects the cart of a %s command when it is not URL safe',
    command => {
      ['', '%20', 'a%26host%3Dexample.com', 'a,b', 'a%2Fb'].forEach(cart => {
        expectRejection(
          `/${command}?cart=${cart}`,
          'cart must be letters, digits, - or _',
        );
      });
    },
  );

  it.each(['', '399', '600', '200', '-404', '404x', '1e3'])(
    'rejects the preload status %p',
    preloadStatus => {
      expectRejection(
        `/preloadStandIn?preloadStatus=${preloadStatus}`,
        'preloadStatus must be an integer from 400 to 599',
      );
    },
  );

  it('parses the clear preload command', () => {
    expect(parse('/clearPreload')).toEqual({command: 'clearPreload'});
  });

  it('rejects clear preload parameters', () => {
    expectRejection(
      '/clearPreload?enabled=true',
      'Unknown clearPreload parameters: enabled',
    );
  });

  it.each([
    ['true', true],
    ['false', false],
  ])('parses the preloading command with enabled=%s', (parameter, enabled) => {
    expect(parse(`/preloading?enabled=${parameter}`)).toEqual({
      command: 'preloading',
      enabled,
    });
  });

  it.each(['/preloading', '/preloading?enabled=', '/preloading?enabled=yes'])(
    'rejects the preloading command %s',
    path => {
      expectRejection(path, 'enabled must be true or false');
    },
  );

  it('rejects unknown preloading parameters', () => {
    expectRejection(
      '/preloading?enabled=true&cart=first',
      'Unknown preloading parameters: cart',
    );
  });
});
