"""`DEBUG` is already a function here, so adding a flag would shadow it."""


def DEBUG(*args):
    pass


while True:
    print("tick")
