import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createShareLoader } from "../public/js/share-loader.js";
import { retryDelay } from "../public/js/share.js";

const failure = { status: 503, body: { error: "unavailable" } };

describe("the share loader", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function loaderWith(answers: Array<typeof failure | { status: 200; body: object }>) {
    const fetchTargets = vi.fn(async () => answers.shift() ?? failure);
    const onLoaded = vi.fn();
    const onFailed = vi.fn();
    return {
      loader: createShareLoader({ fetchTargets, onLoaded, onFailed }),
      fetchTargets,
      onLoaded,
      onFailed,
    };
  }

  it("asks again after a failure", async () => {
    const { loader, fetchTargets, onFailed } = loaderWith([failure, { status: 200, body: {} }]);
    await loader.reload(1);
    expect(onFailed).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(retryDelay(1));
    expect(fetchTargets).toHaveBeenCalledTimes(2);
  });

  it("stops asking and says nothing once the page is gone", async () => {
    const { loader, fetchTargets, onFailed } = loaderWith([failure]);
    await loader.reload(1);
    loader.stop();
    await vi.advanceTimersByTimeAsync(retryDelay(1) * 10);
    expect(fetchTargets).toHaveBeenCalledTimes(1);
    expect(onFailed).toHaveBeenCalledTimes(1);
  });

  it("drops the answer of a load that was under way when the page went away", async () => {
    let finish: (answer: typeof failure) => void = () => {};
    const fetchTargets = vi.fn(() => new Promise<typeof failure>((resolve) => (finish = resolve)));
    const onFailed = vi.fn();
    const loader = createShareLoader({ fetchTargets, onLoaded: vi.fn(), onFailed });
    const loading = loader.reload(1);
    loader.stop();
    finish(failure);
    await loading;
    await vi.advanceTimersByTimeAsync(retryDelay(1) * 10);
    expect(onFailed).not.toHaveBeenCalled();
    expect(fetchTargets).toHaveBeenCalledTimes(1);
  });

  it("loads again when the addresses are needed again while a dropped load is still under way", async () => {
    const answers: Array<(answer: { status: 200; body: object }) => void> = [];
    const fetchTargets = vi.fn(
      () => new Promise<{ status: 200; body: object }>((resolve) => answers.push(resolve)),
    );
    const onLoaded = vi.fn();
    const loader = createShareLoader({ fetchTargets, onLoaded, onFailed: vi.fn() });
    loader.ensure(1);
    loader.stop();
    loader.ensure(1);
    answers[0]?.({ status: 200, body: { stale: true } });
    await vi.advanceTimersByTimeAsync(0);
    answers[1]?.({ status: 200, body: { fresh: true } });
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchTargets).toHaveBeenCalledTimes(2);
    expect(onLoaded.mock.calls).toEqual([[{ fresh: true }]]);
  });
});
