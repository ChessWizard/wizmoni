/** Stands in for the console's sign-in in this server's bundle: nobody is signed in here, callers are known by their key. */
export async function currentUser(): Promise<null> {
  return null;
}
