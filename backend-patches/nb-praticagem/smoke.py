"""Verificação explícita com uma questão numérica e outra digitalizada, sem dados de alunos."""
from nb_praticagem_chat import ACTION, APP, handle_portal, bank, validate

def run():
    for item in ["0","dpc2011-55"]:
        q=bank()[item]
        data={"action":ACTION, "item":item, "order":q.get("order", [3,2,0,1]), "selected":None, "turns":[],
              "question":"Qual a letra correta? Explique o motivo em uma frase, com o cálculo ou a regra aplicável."}
        validate(data)
        status, reply=handle_portal({"portalApp": APP, "oid":"teste", "email":"teste@example.org"},
                                   data, {"teste@example.org"})
        print(item,status,reply.get("answer",reply.get("error"))[:261])
        assert status==200 and set(reply)=={"answer"}


if __name__=="__main__":
    run()
