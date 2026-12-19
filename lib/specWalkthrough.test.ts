import { expect, it, vi } from 'vitest';
import { walkthrough } from './specWalkthrough';

it('captures automatically, follows the latest view and stops when there is no new screen', async () => {
  const request = vi
    .fn()
    .mockResolvedValueOnce({ image: 'a', id: '1' })
    .mockResolvedValueOnce({ image: 'b', id: '2', finding: 'menu' })
    .mockResolvedValueOnce({ finding: 'duration' });
  const show = vi.fn(),
    update = vi.fn();
  await walkthrough(request, 'topic', show, update);
  expect(request.mock.calls).toEqual([
    ['capture', { automatic: true }],
    ['explore', { shot: '1', scope: 'topic', automatic: true, observeOnly: false }],
    ['explore', { shot: '2', scope: 'topic\nmenu', automatic: true, observeOnly: false }],
  ]);
  expect(show).toHaveBeenCalledTimes(2);
  expect(update).toHaveBeenLastCalledWith('topic\nmenu\nduration');
});
it('keeps evidence on errors and never starts writing', async () => {
  const show = vi.fn();
  const request = vi
    .fn()
    .mockResolvedValueOnce({ image: 'a', id: '1' })
    .mockRejectedValueOnce(Error('sign in'));
  await expect(walkthrough(request, 'topic', show, vi.fn())).rejects.toThrow('sign in');
  expect(show).toHaveBeenCalledWith({ image: 'a', id: '1' });
  expect(request).toHaveBeenCalledTimes(2);
});
it('limits navigation and observes the last screen', async () => {
  let n = 0;
  const request = vi.fn(async (_action: string, body: object) => ({ image: 'a', id: String(++n) }));
  await walkthrough(request, 'topic', vi.fn(), vi.fn());
  expect(request).toHaveBeenCalledTimes(5);
  expect(request.mock.calls[4][1]).toMatchObject({ observeOnly: true });
});

it.each([['brief',2],['detailed',5]] as const)('limits %s walkthroughs and leaves room for review',async (depth,count)=>{
  let n=0;
  const request=vi.fn(async (_action:string,_body:object)=>({id:String(++n),image:'img'}));
  const show=vi.fn();
  await walkthrough(request,'refresh',show,vi.fn(),depth);
  expect(show).toHaveBeenCalledTimes(count);
  expect(request.mock.calls[request.mock.calls.length-1][1]).toMatchObject({observeOnly:true});
});
