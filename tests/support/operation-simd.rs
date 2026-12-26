// M6 experiment: host writes at most 100,000 integers in [-100, 100].
// Each lane and the final sum fit in i32, regardless of reduction order.
use core::arch::wasm32::*;

const CAPACITY: usize = 100_000;
static mut VALUES: [i32; CAPACITY] = [0; CAPACITY];

#[no_mangle]
pub extern "C" fn input() -> *mut i32 {
    core::ptr::addr_of_mut!(VALUES).cast()
}

#[no_mangle]
pub extern "C" fn positive_sum(len: usize) -> i32 {
    assert!(len <= CAPACITY);
    let ptr = input();
    // The module is single-threaded. Every load stays inside the validated prefix.
    unsafe {
        let zero = i32x4_splat(0);
        let mut total = zero;
        let mut i = 0;
        while i + 4 <= len {
            let xs = v128_load(ptr.add(i).cast());
            total = i32x4_add(total, v128_and(xs, i32x4_gt(xs, zero)));
            i += 4;
        }
        let mut result = i32x4_extract_lane::<0>(total)
            + i32x4_extract_lane::<1>(total)
            + i32x4_extract_lane::<2>(total)
            + i32x4_extract_lane::<3>(total);
        while i < len {
            result += (*ptr.add(i)).max(0);
            i += 1;
        }
        result
    }
}
