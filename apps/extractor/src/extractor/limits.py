"""The size this service refuses to exceed.

In its own module because the HTTP layer and the request model both need it,
and the cap living in one of them meant the other imported it from a layer it
should not depend on — or, worse, kept its own copy.
"""

#: Largest document this service will hold in memory. The Node API caps
#: uploads well below this; the limit is here so a request that got past it
#: cannot turn the container's memory limit into a restart loop.
MAX_DOCUMENT_BYTES = 20 * 1024 * 1024

#: The same cap expressed in base64 characters, with room for padding. Base64
#: encodes 3 bytes into 4 characters, so a string longer than this cannot
#: decode to anything within the cap — and comparing lengths costs nothing,
#: while decoding first costs a full copy of the document.
MAX_BASE64_CHARACTERS = (MAX_DOCUMENT_BYTES + 2) // 3 * 4 + 4
