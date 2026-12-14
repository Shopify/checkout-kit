import { expect, test } from "../../support/accelerated-checkout-buttons";

// Expected values are copied from Portable Wallets' button sizing, which the skeleton must match.
// Its cart container sizes every button to its grid, one wallet included.

type Layout = "horizontal" | "vertical";
type Properties = Readonly<Record<string, string>>;

const blockSize = "--shopify-accelerated-checkout-button-block-size";
const inlineSize = "--shopify-accelerated-checkout-button-inline-size";
const borderRadius = "--shopify-accelerated-checkout-button-border-radius";
const sizeProperties = [blockSize, inlineSize, borderRadius];

const sizeCases: ReadonlyArray<readonly [string, Properties]> = [
  ["defaults", {}],
  ["block size", { [blockSize]: "50px" }],
  ["inline size", { [inlineSize]: "30px" }],
  ["block and inline size", { [blockSize]: "50px", [inlineSize]: "30px" }],
  ["block size below the minimum", { [blockSize]: "10px" }],
  ["inline size above the maximum", { [inlineSize]: "80px" }],
  ["block size above the maximum", { [blockSize]: "80px" }],
];

// Heights for each of `sizeCases`, clamped to 25–55px.
/** Horizontal cart grid: inline size, then block size, then 42px. */
const cartGridHorizontal = ["42px", "50px", "30px", "30px", "25px", "55px", "55px"];
/** Vertical cart grid: block size, then 54px. */
const cartGridVertical = ["54px", "50px", "54px", "50px", "25px", "54px", "55px"];

// Unset shows every wallet. Before bootstrap, every count shows one slot of the cart grid.
const expectedHeights: ReadonlyArray<readonly [number | undefined, Layout, ReadonlyArray<string>]> =
  [
    [4, "horizontal", cartGridHorizontal],
    [2, "horizontal", cartGridHorizontal],
    [4, "vertical", cartGridVertical],
    [undefined, "horizontal", cartGridHorizontal],
    [2, "vertical", cartGridVertical],
    [1, "horizontal", cartGridHorizontal],
    [1, "vertical", cartGridVertical],
  ];

test.describe("Loading skeleton", () => {
  for (const [walletCount, layout, heights] of expectedHeights) {
    test(`sizes the skeleton like Portable Wallets for walletCount ${walletCount ?? "unset"}, ${layout}`, async ({
      walletsLab,
    }) => {
      await walletsLab.holdSkeleton(walletCount, layout);

      for (const [index, [name, properties]] of sizeCases.entries()) {
        await walletsLab.setMerchantProperties(sizeProperties, properties);
        await expect
          .poll(
            () =>
              walletsLab.skeletonSlots.evaluate((element) => getComputedStyle(element).blockSize),
            {
              message: name,
            },
          )
          .toBe(heights[index]);
      }
      await expect(walletsLab.releaseLoading).toBeEnabled();
    });
  }

  for (const [walletCount, layout, defaultRadius] of [
    [4, "horizontal", "4px"],
    [2, "horizontal", "4px"],
    [4, "vertical", "4px"],
    [undefined, "horizontal", "4px"],
    [1, "horizontal", "4px"],
    [1, "vertical", "4px"],
  ] as const) {
    test(`rounds the skeleton like Portable Wallets for walletCount ${walletCount ?? "unset"}, ${layout}`, async ({
      walletsLab,
    }) => {
      await walletsLab.holdSkeleton(walletCount, layout);
      const radius = () =>
        walletsLab.skeleton.evaluate((element) => getComputedStyle(element).borderRadius);

      await expect.poll(radius).toBe(defaultRadius);
      await walletsLab.setMerchantProperties(sizeProperties, { [borderRadius]: "18px" });
      await expect.poll(radius).toBe("18px");
      await expect(walletsLab.releaseLoading).toBeEnabled();
    });
  }

  test("caps pill, large, and percentage border radii at half a button height as the skeleton expands", async ({
    walletsLab,
  }) => {
    const radius = () =>
      walletsLab.skeleton.evaluate((element) => getComputedStyle(element).borderRadius);

    await walletsLab.holdExpandedSkeleton(3, "vertical");
    // Expanded 3-row vertical block (~178px tall); pill radius still caps at 54px / 2 = 27px.
    await expect
      .poll(() => walletsLab.skeleton.evaluate((element) => element.getBoundingClientRect().height))
      .toBeGreaterThan(150);

    for (const [name, properties, expected] of [
      ["pill radius on default vertical slot", { [borderRadius]: "9999px" }, "27px"],
      [
        "pill radius on minimum clamped height",
        { [blockSize]: "10px", [borderRadius]: "9999px" },
        "12.5px",
      ],
      [
        "pill radius on maximum clamped height",
        { [blockSize]: "80px", [borderRadius]: "9999px" },
        "27.5px",
      ],
      ["unitless zero", { [borderRadius]: "0" }, "0px"],
      [
        "percentage radius capped at half button height",
        { [borderRadius]: "50%" },
        "min(50%, 27px)",
      ],
    ] as ReadonlyArray<readonly [string, Properties, string]>) {
      await walletsLab.setMerchantProperties(sizeProperties, properties);
      await expect.poll(radius, { message: name }).toBe(expected);
    }

    // Horizontal layout caps by inline-size, then block-size, then 42px (21px half-height).
    await walletsLab.setColumnWidth(200);
    await walletsLab.layout.selectOption("horizontal");
    await expect(walletsLab.skeletonSlots).toHaveCount(3);

    for (const [name, properties, expected] of [
      ["pill radius on default horizontal slot", { [borderRadius]: "9999px" }, "21px"],
      [
        "pill radius follows inline-size in horizontal layout",
        { [blockSize]: "50px", [inlineSize]: "30px", [borderRadius]: "9999px" },
        "15px",
      ],
      ["percentage radius on default horizontal slot", { [borderRadius]: "50%" }, "min(50%, 21px)"],
    ] as ReadonlyArray<readonly [string, Properties, string]>) {
      await walletsLab.setMerchantProperties(sizeProperties, properties);
      await expect.poll(radius, { message: name }).toBe(expected);
    }
    await expect(walletsLab.releaseLoading).toBeEnabled();
  });
});
