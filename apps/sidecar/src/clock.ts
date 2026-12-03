/** The wall clock, in one place so code that reads the time takes it as a mockable dependency. */
export const now = (): Date => new Date();
